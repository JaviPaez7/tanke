import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROUTE_KM,
  formatDuration,
  formatRouteKm,
  readRouteKm,
  stationsWithinRoute,
} from "./routeResults.js";
import { emptyResultsMessage, zoneLabel } from "./emptyResults.js";

describe("modo ruta del buscador", () => {
  it("filtra por la distancia a la ruta que elige la persona", () => {
    const stations = [
      { id: "a", routeKm: 0.03 },
      { id: "b", routeKm: 1 },
      { id: "c", routeKm: 2.4 },
    ];
    expect(stationsWithinRoute(stations, 1).map((s) => s.id)).toEqual(["a", "b"]);
    expect(stationsWithinRoute(stations, 5)).toHaveLength(3);
  });

  it("decide con la misma cifra que enseña la tarjeta", () => {
    const stations = [{ id: "cerca", routeKm: 0.52 }, { id: "lejos", routeKm: 0.56 }];
    expect(stationsWithinRoute(stations, 0.5).map((s) => s.id)).toEqual(["cerca"]);
  });

  it("solo acepta distancias guardadas dentro del control", () => {
    expect(readRouteKm("2.5")).toBe(2.5);
    expect(readRouteKm("0.7")).toBe(0.5);
    expect(readRouteKm("40")).toBe(DEFAULT_ROUTE_KM);
    expect(readRouteKm(null)).toBe(DEFAULT_ROUTE_KM);
    expect(readRouteKm("hola")).toBe(DEFAULT_ROUTE_KM);
  });

  it("cuenta el viaje en minutos y horas", () => {
    expect(formatDuration(6.5)).toBe("7 min");
    expect(formatDuration(0.2)).toBe("1 min");
    expect(formatDuration(85)).toBe("1 h 25 min");
    expect(formatDuration(180)).toBe("3 h");
  });

  it("escribe los km sin ceros de más", () => {
    expect(formatRouteKm(1)).toBe("1");
    expect(formatRouteKm(0.5)).toBe("0,5");
  });

  it("el aviso sin resultados habla de la ruta", () => {
    const zone = zoneLabel({
      routeMaxKm: 0.5,
      userLocation: { lat: 28.1, lng: -15.4 },
      searchRadius: 20,
      selectedMunicipality: "Telde",
      selectedProvince: "Las Palmas",
    });
    expect(zone).toBe("a menos de 0,5 km de tu ruta");
    const message = emptyResultsMessage({
      searchTerm: "",
      fuelLabel: "GLP",
      fuelIsCause: false,
      zone,
      onRoute: true,
    });
    expect(message.title).toBe("No hay gasolineras a menos de 0,5 km de tu ruta");
    expect(message.hint).toBe("Aumenta la distancia máxima a la ruta.");
  });
});
