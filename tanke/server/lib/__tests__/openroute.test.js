import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  NoRouteError,
  RoutingProviderError,
  RoutingUnavailableError,
  drivingRoute,
  geocode,
  isRoutingEnabled,
} from "../openroute.js";

function respond(status, body) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

beforeEach(() => {
  vi.stubEnv("ORS_API_KEY", "clave-de-prueba");
  vi.stubEnv("ORS_API_BASE", "");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("OpenRouteService", () => {
  it("sin clave no existe ni llama a nadie", async () => {
    vi.stubEnv("ORS_API_KEY", "");
    const fetch = respond(200, {});
    vi.stubGlobal("fetch", fetch);
    expect(isRoutingEnabled()).toBe(false);
    await expect(geocode("Telde")).rejects.toBeInstanceOf(RoutingUnavailableError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("busca lugares solo en España, cerca del foco, con la clave en la cabecera", async () => {
    const fetch = respond(200, {
      features: [
        {
          geometry: { coordinates: [-15.4296, 28.1412] },
          properties: {
            name: "Sitycleta Santa Catalina",
            locality: "Las Palmas de Gran Canaria",
            localadmin: "Las Palmas de Gran Canaria",
            county: "Gran Canaria",
          },
        },
      ],
    });
    vi.stubGlobal("fetch", fetch);

    const place = await geocode("Santa Catalina, Las Palmas de Gran Canaria", {
      focus: { lat: 28.108, lng: -15.417 },
    });

    expect(place).toEqual({
      label: "Sitycleta Santa Catalina, Las Palmas de Gran Canaria",
      name: "Sitycleta Santa Catalina",
      areas: ["Las Palmas de Gran Canaria", "Gran Canaria"],
      lat: 28.1412,
      lng: -15.4296,
    });
    const [url, init] = fetch.mock.calls[0];
    const params = new URL(url).searchParams;
    expect(url).toMatch(/^https:\/\/api\.heigit\.org\/pelias\/v1\/search\?/);
    expect(params.get("text")).toBe("Santa Catalina, Las Palmas de Gran Canaria");
    expect(params.get("boundary.country")).toBe("ES");
    expect(params.get("focus.point.lat")).toBe("28.1080");
    expect(params.get("focus.point.lon")).toBe("-15.4170");
    expect(init.headers.Authorization).toBe("clave-de-prueba");
  });

  it("no repite el municipio si ya va en el nombre y sin resultados da null", async () => {
    vi.stubGlobal(
      "fetch",
      respond(200, {
        features: [
          { geometry: { coordinates: [-15.43, 28.1] }, properties: { name: "Telde", locality: "Telde" } },
        ],
      }),
    );
    expect((await geocode("Telde")).label).toBe("Telde");

    vi.stubGlobal("fetch", respond(200, { features: [] }));
    expect(await geocode("Ningunsitio")).toBeNull();
  });

  it("la base se puede cambiar si el servicio se muda", async () => {
    vi.stubEnv("ORS_API_BASE", "https://ors.example.org/");
    const fetch = respond(200, { features: [] });
    vi.stubGlobal("fetch", fetch);
    await geocode("Telde");
    expect(fetch.mock.calls[0][0]).toMatch(/^https:\/\/ors\.example\.org\/pelias\/v1\/search\?/);
  });

  it("devuelve la ruta en [lat, lng], km y minutos", async () => {
    const fetch = respond(200, {
      features: [
        {
          geometry: {
            coordinates: [
              [-15.417, 28.108],
              [-15.43, 28.141],
            ],
          },
          properties: { summary: { distance: 4783.2, duration: 391.9 } },
        },
      ],
    });
    vi.stubGlobal("fetch", fetch);

    const route = await drivingRoute({ lat: 28.108, lng: -15.417 }, { lat: 28.141, lng: -15.43 });

    expect(route.points).toEqual([
      [28.108, -15.417],
      [28.141, -15.43],
    ]);
    expect(route.distanceKm).toBeCloseTo(4.783, 3);
    expect(route.durationMin).toBeCloseTo(6.53, 2);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson");
    expect(JSON.parse(init.body).coordinates).toEqual([
      [-15.417, 28.108],
      [-15.43, 28.141],
    ]);
  });

  it("sin carretera entre los dos puntos es NoRouteError; otros fallos no", async () => {
    vi.stubGlobal(
      "fetch",
      respond(404, { error: { code: 2009, message: "Route could not be found" } }),
    );
    await expect(drivingRoute({ lat: 28.1, lng: -15.4 }, { lat: 40.4, lng: -3.7 })).rejects.toBeInstanceOf(
      NoRouteError,
    );

    vi.stubGlobal("fetch", respond(403, { error: "Quota exceeded" }));
    await expect(drivingRoute({ lat: 28.1, lng: -15.4 }, { lat: 28.2, lng: -15.5 })).rejects.toBeInstanceOf(
      RoutingProviderError,
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    await expect(geocode("Telde")).rejects.toBeInstanceOf(RoutingProviderError);
  });
});
