import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Una ruta recta norte-sur por Las Palmas (lng -15.42, de 28.10 a 28.14) y
// gasolineras a distancias conocidas: a 0,5 km, a 3 km y a 8 km del trazado.
// Un grado de longitud allí son unos 98 km.
const fixtures = vi.hoisted(() => {
  const station = (id, provinceId, lat, lng, price95 = 1.4) => ({
    id,
    name: `E.S. ${id}`,
    address: "",
    municipality: "Palmas de Gran Canaria (Las)",
    province: "",
    provinceId,
    priceDiesel: 1.5,
    price95,
    price98: 0,
    priceGLP: 0,
    priceCNG: 0,
    lat,
    lng,
  });
  const byProvince = {
    35: [
      station("cerca", "35", 28.12, -15.415, 1.45),
      station("a-3-km", "35", 28.13, -15.39, 1.3),
      station("lejos", "35", 28.12, -15.34),
    ],
    38: [station("tenerife", "38", 28.46, -16.25)],
    28: [station("madrid", "28", 40.42, -3.7)],
  };
  const points = Object.values(byProvince)
    .flat()
    .map(({ id, provinceId, lat, lng }) => ({ id, provinceId, lat, lng }));
  return { byProvince, points };
});

const stations = vi.hoisted(() => ({
  stationPoints: vi.fn(async () => fixtures.points),
  fetchStationsCached: vi.fn(async (id) => ({
    stations: fixtures.byProvince[id] || [],
    fetchedAt: 1_700_000_000_000,
    stale: false,
  })),
}));
vi.mock("../stations.js", () => stations);

const ors = vi.hoisted(() => ({
  geocode: vi.fn(),
  drivingRoute: vi.fn(),
}));
vi.mock("../openroute.js", async (importOriginal) => ({
  ...(await importOriginal()),
  geocode: ors.geocode,
  drivingRoute: ors.drivingRoute,
}));
// La ruta importa el limitador de auth.js, que a su vez carga Prisma.
vi.mock("../../db.js", () => ({ prisma: null, requireDb: (_req, _res, next) => next() }));

import { NoRouteError } from "../openroute.js";
import {
  MAX_CORRIDOR_KM,
  PlaceNotFoundError,
  resetRouteState,
  searchAlongRoute,
  shownPlace,
} from "../routeSearch.js";
import { parseEndpoint, registerRouteRoutes } from "../../routes/route.js";

// Lo que devuelve de verdad el buscador de OpenRouteService: un punto
// concreto cuyo nombre no es el que se pidió.
const LAS_PALMAS = ["Las Palmas de Gran Canaria"];
const SAN_TELMO = {
  label: "Estación San Telmo, Las Palmas de Gran Canaria",
  name: "Estación San Telmo",
  areas: LAS_PALMAS,
  lat: 28.1,
  lng: -15.42,
};
const SANTA_CATALINA = {
  label: "Sitycleta Santa Catalina, Las Palmas de Gran Canaria",
  name: "Sitycleta Santa Catalina",
  areas: LAS_PALMAS,
  lat: 28.14,
  lng: -15.42,
};
const STRAIGHT_ROUTE = {
  points: [
    [28.1, -15.42],
    [28.11, -15.42],
    [28.12, -15.42],
    [28.13, -15.42],
    [28.14, -15.42],
  ],
  distanceKm: 4.783,
  durationMin: 6.53,
};

function placesByName() {
  ors.geocode.mockImplementation(async (text) => {
    if (/san telmo/i.test(text)) return SAN_TELMO;
    if (/santa catalina/i.test(text)) return SANTA_CATALINA;
    return null;
  });
}

beforeEach(() => {
  resetRouteState();
  vi.clearAllMocks();
  placesByName();
  ors.drivingRoute.mockResolvedValue(STRAIGHT_ROUTE);
});

describe("búsqueda por ruta", () => {
  it("de San Telmo a Santa Catalina: solo las gasolineras del trazado", async () => {
    const result = await searchAlongRoute({
      from: { place: "San Telmo, Las Palmas de Gran Canaria" },
      to: { place: "Santa Catalina, Las Palmas de Gran Canaria" },
      provinceId: "35",
    });

    expect(result.route).toMatchObject({
      from: { label: "San Telmo, Las Palmas de Gran Canaria", lat: 28.1, lng: -15.42 },
      to: { label: "Santa Catalina, Las Palmas de Gran Canaria" },
      distanceKm: 4.8,
      durationMin: 7,
    });
    // La recta con puntos intermedios se simplifica a sus dos extremos.
    expect(result.route.points).toEqual([
      [28.1, -15.42],
      [28.14, -15.42],
    ]);
    expect(result.maxKm).toBe(MAX_CORRIDOR_KM);

    const ids = result.stations.map((s) => s.id).sort();
    expect(ids).toEqual(["a-3-km", "cerca"]);
    const near = result.stations.find((s) => s.id === "cerca");
    expect(near.routeKm).toBeCloseTo(0.49, 1);
    expect(near.alongKm).toBeCloseTo(2.2, 1);
    expect(near.price95).toBe(1.45);

    // Solo se cargan las provincias que toca la ruta.
    expect(stations.fetchStationsCached).toHaveBeenCalledTimes(1);
    expect(stations.fetchStationsCached).toHaveBeenCalledWith("35");
    expect(result.stale).toBe(false);
  });

  it("el origen se busca cerca de la zona elegida y el destino cerca del origen", async () => {
    await searchAlongRoute({
      from: { place: "San Telmo" },
      to: { place: "Santa Catalina" },
      provinceId: "35",
    });

    const [originCall, destinationCall] = ors.geocode.mock.calls;
    // Centro de las gasolineras de Las Palmas del índice de prueba.
    expect(originCall[1].focus.lat).toBeCloseTo(28.123, 2);
    expect(originCall[1].focus.lng).toBeCloseTo(-15.383, 2);
    expect(destinationCall[1].focus).toMatchObject({ lat: 28.1, lng: -15.42 });
  });

  it("desde donde estás no busca el origen", async () => {
    const result = await searchAlongRoute({
      from: { lat: 28.1, lng: -15.42 },
      to: { place: "Santa Catalina" },
    });
    expect(result.route.from.label).toBe("Tu ubicación");
    expect(ors.geocode).toHaveBeenCalledTimes(1);
    expect(ors.geocode.mock.calls[0][1].focus).toMatchObject({ lat: 28.1, lng: -15.42 });
  });

  it("la misma búsqueda sale de caché sin gastar cupo", async () => {
    const query = { from: { place: "San Telmo" }, to: { place: "Santa Catalina" }, provinceId: "35" };
    await searchAlongRoute(query);
    await searchAlongRoute({ ...query, from: { place: "san  TELMO" } });
    expect(ors.geocode).toHaveBeenCalledTimes(2);
    expect(ors.drivingRoute).toHaveBeenCalledTimes(1);
  });

  it("si no encuentra un lugar lo dice, y no lo guarda", async () => {
    await expect(
      searchAlongRoute({ from: { place: "San Telmo" }, to: { place: "Atlántida" } }),
    ).rejects.toMatchObject({ place: "Atlántida" });
    await expect(
      searchAlongRoute({ from: { place: "San Telmo" }, to: { place: "Atlántida" } }),
    ).rejects.toBeInstanceOf(PlaceNotFoundError);
    expect(ors.geocode.mock.calls.filter(([text]) => text === "Atlántida")).toHaveLength(2);
    expect(ors.drivingRoute).not.toHaveBeenCalled();
  });

  it("carga todas las provincias que cruza el trayecto y avisa si alguna es copia vieja", async () => {
    // Ruta de mentira que pasa por Las Palmas y por Tenerife.
    ors.drivingRoute.mockResolvedValue({
      points: [
        [28.12, -15.42],
        [28.46, -16.25],
      ],
      distanceKm: 100,
      durationMin: 90,
    });
    stations.fetchStationsCached.mockImplementation(async (id) => ({
      stations: fixtures.byProvince[id],
      fetchedAt: id === "38" ? 1_600_000_000_000 : 1_700_000_000_000,
      stale: id === "38",
    }));

    const result = await searchAlongRoute({
      from: { lat: 28.12, lng: -15.42 },
      to: { lat: 28.46, lng: -16.25 },
    });

    expect(stations.fetchStationsCached.mock.calls.map(([id]) => id).sort()).toEqual(["35", "38"]);
    expect(result.stations.map((s) => s.id)).toContain("tenerife");
    expect(result.stale).toBe(true);
    expect(result.fetchedAt).toBe(1_600_000_000_000);
  });
});

describe("POST /api/route/search", () => {
  let server;
  let base;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    registerRouteRoutes(app);
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  const post = async (body) => {
    const res = await fetch(`${base}/api/route/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };

  it("valida origen y destino antes de gastar una llamada", async () => {
    expect((await post({ to: { place: "Santa Catalina" } })).status).toBe(400);
    expect((await post({ from: { lat: 51.5, lng: -0.12 }, to: { place: "Santa Catalina" } })).status).toBe(400);
    expect((await post({ from: { place: "x" }, to: { place: "Santa Catalina" } })).status).toBe(400);
    expect((await post({ from: { place: "San Telmo" }, to: { place: "a".repeat(101) } })).status).toBe(400);
    expect(ors.geocode).not.toHaveBeenCalled();
  });

  it("devuelve la ruta y las gasolineras", async () => {
    const res = await post({
      from: { lat: 28.1, lng: -15.42 },
      to: { place: "Santa Catalina, Las Palmas de Gran Canaria" },
      province: "Las Palmas",
    });
    expect(res.status).toBe(200);
    expect(res.data.route.to.label).toBe("Santa Catalina, Las Palmas de Gran Canaria");
    expect(res.data.stations.map((s) => s.id).sort()).toEqual(["a-3-km", "cerca"]);
  });

  it("explica los fallos con palabras", async () => {
    const notFound = await post({ from: { lat: 28.1, lng: -15.42 }, to: { place: "Atlántida" } });
    expect(notFound.status).toBe(404);
    expect(notFound.data.error).toMatch(/No encuentro «Atlántida»/);

    ors.drivingRoute.mockRejectedValueOnce(new NoRouteError("2009"));
    const noRoute = await post({ from: { lat: 28.1, lng: -15.42 }, to: { place: "Santa Catalina" } });
    expect(noRoute.status).toBe(422);
    expect(noRoute.data.error).toMatch(/No hay ruta por carretera/);

    const same = await post({ from: { lat: 28.14, lng: -15.42 }, to: { place: "Santa Catalina" } });
    expect(same.status).toBe(422);
  });
});

describe("parseEndpoint", () => {
  it("acepta coordenadas de España (también Canarias) o un lugar", () => {
    expect(parseEndpoint({ lat: "28.1", lng: "-15.42" })).toEqual({ lat: 28.1, lng: -15.42 });
    expect(parseEndpoint({ lat: 39.57, lng: 2.65 })).toEqual({ lat: 39.57, lng: 2.65 });
    expect(parseEndpoint({ place: "  San   Telmo " })).toEqual({ place: "San Telmo" });
    expect(parseEndpoint({ lat: null, lng: null })).toBeNull();
    expect(parseEndpoint({ lat: 0, lng: 0 })).toBeNull();
    expect(parseEndpoint("San Telmo")).toBeNull();
  });
});

describe("nombre de los lugares", () => {
  it("enseña lo que se pidió con el municipio donde se encontró", () => {
    expect(shownPlace("San Telmo, Las Palmas de Gran Canaria", SAN_TELMO)).toBe(
      "San Telmo, Las Palmas de Gran Canaria",
    );
    expect(
      shownPlace("Aeropuerto de Gran Canaria", { name: "Aeropuerto de Gran Canaria", areas: ["Telde"] }),
    ).toBe("Aeropuerto de Gran Canaria, Telde");
  });

  it("si el buscador se va a otra isla, el municipio lo delata", () => {
    const tenerife = { name: "Santa Catalina", areas: ["Santa Catalina", "La Guancha"] };
    expect(shownPlace("Santa Catalina", tenerife)).toBe("Santa Catalina, La Guancha");
    expect(shownPlace("Santa Catalina, Las Palmas de Gran Canaria", tenerife)).toBe(
      "Santa Catalina, La Guancha",
    );
  });

  it("una ciudad no se repite", () => {
    expect(shownPlace("Valencia", { name: "Valencia", areas: ["Valencia"] })).toBe("Valencia");
    expect(shownPlace("Las Palmas de Gran Canaria", { name: "Las Palmas de Gran Canaria", areas: LAS_PALMAS })).toBe(
      "Las Palmas de Gran Canaria",
    );
  });

  it("arregla las mayúsculas de lo escrito todo en minúsculas o en mayúsculas", () => {
    expect(shownPlace("santa catalina, las palmas", SANTA_CATALINA)).toBe(
      "Santa Catalina, Las Palmas de Gran Canaria",
    );
    expect(shownPlace("PARQUE DE SAN TELMO", SAN_TELMO)).toBe("Parque de San Telmo, Las Palmas de Gran Canaria");
    expect(shownPlace("McDonald's Mesa y López", { areas: LAS_PALMAS })).toBe(
      "McDonald's Mesa y López, Las Palmas de Gran Canaria",
    );
  });

  it("sin municipio del buscador se queda con lo escrito", () => {
    expect(shownPlace("San Telmo, Las Palmas de Gran Canaria", { label: "San Telmo" })).toBe(
      "San Telmo, Las Palmas de Gran Canaria",
    );
  });
});
