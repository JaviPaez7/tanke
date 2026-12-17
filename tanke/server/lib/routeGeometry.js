/**
 * Geometría de la búsqueda por ruta: qué gasolineras quedan cerca de un
 * trazado y en qué punto del viaje.
 *
 * Las distancias son en línea recta hasta el tramo más cercano. Para saber si
 * una gasolinera está "de camino" basta: el desvío real (ida y vuelta por
 * calles) no se calcula, porque costaría una ruta por estación.
 *
 * Coordenadas siempre como [lat, lng].
 */

const EARTH_RADIUS_KM = 6371;
const KM_PER_DEG = (Math.PI / 180) * EARTH_RADIUS_KM;
const RAD = Math.PI / 180;
// Tramos por bloque. Cada bloque guarda su caja: una estación lejos de la caja
// no se compara con ninguno de sus tramos, y toda España contra una ruta larga
// tarda unos milisegundos.
const CHUNK_SIZE = 32;

export function haversineKm(lat1, lng1, lat2, lng2) {
  const dLat = (lat2 - lat1) * RAD;
  const dLng = (lng2 - lng1) * RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Distancia de p al segmento a-b en un plano local centrado en p. A las
// distancias que importan aquí (unos km) el error frente a la esfera es
// despreciable.
function segmentDistance(p, a, b) {
  const cos = Math.cos(p[0] * RAD);
  const ax = (a[1] - p[1]) * cos * KM_PER_DEG;
  const ay = (a[0] - p[0]) * KM_PER_DEG;
  const dx = (b[1] - a[1]) * cos * KM_PER_DEG;
  const dy = (b[0] - a[0]) * KM_PER_DEG;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return { km: Math.hypot(ax + t * dx, ay + t * dy), t };
}

/**
 * Quita puntos que no cambian la forma de la ruta más de `toleranceKm`
 * (Douglas-Peucker). Una ruta larga llega con miles de puntos; con 10-20 m de
 * tolerancia el dibujo y las distancias no cambian y pesa mucho menos.
 */
export function simplifyRoute(points, toleranceKm) {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let farthest = -1;
    let farthestKm = toleranceKm;
    for (let i = first + 1; i < last; i++) {
      const { km } = segmentDistance(points[i], points[first], points[last]);
      if (km > farthestKm) {
        farthestKm = km;
        farthest = i;
      }
    }
    if (farthest !== -1) {
      keep[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Prepara una ruta para muchas consultas: km acumulados y cajas por bloque. */
export function buildRouteIndex(points) {
  const along = [0];
  for (let i = 1; i < points.length; i++) {
    along.push(along[i - 1] + haversineKm(...points[i - 1], ...points[i]));
  }

  const chunks = [];
  for (let start = 0; start < points.length - 1; start += CHUNK_SIZE) {
    const end = Math.min(start + CHUNK_SIZE, points.length - 1);
    const box = { start, end, minLat: Infinity, maxLat: -Infinity, minLng: Infinity, maxLng: -Infinity };
    for (let i = start; i <= end; i++) {
      const [lat, lng] = points[i];
      box.minLat = Math.min(box.minLat, lat);
      box.maxLat = Math.max(box.maxLat, lat);
      box.minLng = Math.min(box.minLng, lng);
      box.maxLng = Math.max(box.maxLng, lng);
    }
    chunks.push(box);
  }

  return { points, along, chunks, lengthKm: along[along.length - 1] ?? 0 };
}

/**
 * A cuántos km de la ruta queda un punto y a qué altura del viaje (km desde
 * el origen). Si está a más de `maxKm` devuelve null.
 */
export function distanceToRoute(index, lat, lng, maxKm) {
  const { points, along, chunks } = index;
  if (points.length === 1) {
    const km = haversineKm(lat, lng, ...points[0]);
    return km <= maxKm ? { routeKm: km, alongKm: 0 } : null;
  }

  const padLat = maxKm / KM_PER_DEG;
  const padLng = maxKm / (KM_PER_DEG * Math.max(Math.cos(lat * RAD), 0.01));
  const p = [lat, lng];
  let best = null;

  for (const box of chunks) {
    if (
      lat < box.minLat - padLat ||
      lat > box.maxLat + padLat ||
      lng < box.minLng - padLng ||
      lng > box.maxLng + padLng
    ) {
      continue;
    }
    for (let i = box.start; i < box.end; i++) {
      const { km, t } = segmentDistance(p, points[i], points[i + 1]);
      if (km <= maxKm && (!best || km < best.routeKm)) {
        best = { routeKm: km, alongKm: along[i] + t * (along[i + 1] - along[i]) };
      }
    }
  }
  return best;
}
