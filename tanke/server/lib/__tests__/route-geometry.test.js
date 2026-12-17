import { describe, expect, it } from "vitest";
import {
  buildRouteIndex,
  distanceToRoute,
  haversineKm,
  simplifyRoute,
} from "../routeGeometry.js";

// Un grado de longitud a la latitud de Las Palmas son unos 98 km.
const KM_PER_LNG_DEG_LP = 111.195 * Math.cos((28.12 * Math.PI) / 180);

describe("geometría de la ruta", () => {
  // Recta norte-sur de unos 4,4 km por Las Palmas.
  const route = buildRouteIndex([
    [28.1, -15.42],
    [28.12, -15.42],
    [28.14, -15.42],
  ]);

  it("mide la ruta en km", () => {
    expect(route.lengthKm).toBeCloseTo(haversineKm(28.1, -15.42, 28.14, -15.42), 6);
    expect(route.lengthKm).toBeCloseTo(4.45, 1);
  });

  it("da la distancia a la ruta y a qué altura del viaje queda", () => {
    const near = distanceToRoute(route, 28.12, -15.415, 5);
    expect(near.routeKm).toBeCloseTo(0.005 * KM_PER_LNG_DEG_LP, 2);
    expect(near.alongKm).toBeCloseTo(2.22, 1);
  });

  it("antes del origen cuenta la distancia hasta el origen", () => {
    const before = distanceToRoute(route, 28.09, -15.42, 5);
    expect(before.routeKm).toBeCloseTo(1.11, 1);
    expect(before.alongKm).toBe(0);
  });

  it("descarta lo que queda más lejos del máximo", () => {
    expect(distanceToRoute(route, 28.12, -15.5, 5)).toBeNull();
    expect(distanceToRoute(route, 28.12, -15.43, 0.5)).toBeNull();
    expect(distanceToRoute(route, 28.12, -15.43, 1)).not.toBeNull();
  });

  it("una ruta de un solo punto mide desde ese punto", () => {
    const single = buildRouteIndex([[28.1, -15.42]]);
    expect(single.lengthKm).toBe(0);
    expect(distanceToRoute(single, 28.1, -15.41, 2).routeKm).toBeCloseTo(0.98, 1);
  });

  it("encuentra el tramo bueno en rutas con muchos bloques", () => {
    // 200 puntos en diagonal: varios bloques de 32 tramos.
    const points = Array.from({ length: 200 }, (_, i) => [36 + i * 0.01, -6 + i * 0.01]);
    const long = buildRouteIndex(points);
    const hit = distanceToRoute(long, 37.5, -4.49, 5);
    expect(hit).not.toBeNull();
    expect(hit.routeKm).toBeLessThan(1);
    expect(hit.alongKm).toBeGreaterThan(long.lengthKm * 0.7);
  });

  it("simplificar quita puntos sin mover la ruta", () => {
    // Una recta con un punto intermedio inútil y una curva de verdad.
    const points = [
      [28.1, -15.42],
      [28.11, -15.42],
      [28.12, -15.42],
      [28.12, -15.4],
    ];
    expect(simplifyRoute(points, 0.01)).toEqual([
      [28.1, -15.42],
      [28.12, -15.42],
      [28.12, -15.4],
    ]);
    expect(simplifyRoute(points.slice(0, 2), 0.01)).toEqual(points.slice(0, 2));
  });
});
