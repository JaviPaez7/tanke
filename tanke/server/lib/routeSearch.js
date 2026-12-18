import { drivingRoute, geocode, RoutingProviderError } from "./openroute.js";
import { buildRouteIndex, distanceToRoute, haversineKm, simplifyRoute } from "./routeGeometry.js";
import { fetchStationsCached, stationPoints } from "./stations.js";

/**
 * Búsqueda por ruta: de un origen (tu posición o un lugar) a un destino, las
 * gasolineras a menos de MAX_CORRIDOR_KM del trazado, con su distancia a la
 * ruta y a qué altura del viaje quedan. El navegador filtra después por la
 * distancia que elija la persona (hasta ese máximo) sin volver a preguntar.
 */

export const MAX_CORRIDOR_KM = 5;
export const MAX_PLACE_LENGTH = 100;

// Cada búsqueda que no sale de caché gasta como mucho una ruta y dos
// búsquedas de lugar del plan gratuito de ORS (2000 y 3000 al día). Al
// llegar al tope se apaga hasta el día siguiente.
const DAILY_LIMIT = Number(process.env.ROUTE_DAILY_LIMIT) || 1000;

// Los lugares no se mueven y las carreteras cambian poco: caché larga.
const PLACE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ROUTE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PLACES = 500;
const MAX_ROUTES = 200;
// 10 m: la ruta dibujada y las distancias no cambian y pesa una fracción.
const SIMPLIFY_KM = 0.01;
// Más cerca que esto, origen y destino son el mismo sitio.
const SAME_PLACE_KM = 0.1;

export class PlaceNotFoundError extends Error {
  constructor(place) {
    super(`No encuentro ${place}`);
    this.place = place;
  }
}
export class RouteLimitError extends Error {}
export class SamePlaceError extends Error {}

const places = new Map();
const routes = new Map();
const usage = { day: "", count: 0 };

export function resetRouteState() {
  places.clear();
  routes.clear();
  usage.day = "";
  usage.count = 0;
}

function remember(map, key, value, max) {
  map.delete(key);
  map.set(key, { at: Date.now(), value });
  while (map.size > max) map.delete(map.keys().next().value);
}

function recall(map, key, ttl) {
  const hit = map.get(key);
  return hit && Date.now() - hit.at < ttl ? hit.value : undefined;
}

function takeDailySlot(now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  if (usage.day !== day) {
    usage.day = day;
    usage.count = 0;
  }
  if (usage.count >= DAILY_LIMIT) return false;
  usage.count += 1;
  return true;
}

// Un cupo por búsqueda, se gaste una llamada o tres, y solo si alguna no
// sale de caché.
function quota() {
  let taken = false;
  return () => {
    if (taken) return;
    if (!takeDailySlot()) throw new RouteLimitError();
    taken = true;
  };
}

const round = (value, decimals) => Number(value.toFixed(decimals));

// "San  Telmo" y "san telmo" son la misma búsqueda.
function placeKey(text) {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const SMALL_WORDS = new Set(["de", "del", "la", "las", "los", "el", "y", "e", "a", "en"]);

// "santa catalina" o "SANTA CATALINA" → "Santa Catalina". Lo que ya trae
// mayúsculas y minúsculas se respeta.
function tidyCase(text) {
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return text;
  return text
    .toLowerCase()
    .split(" ")
    .map((word, i) =>
      i > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(" ");
}

/**
 * Cómo se enseña un lugar: lo que pidió la persona y el municipio donde lo ha
 * encontrado el buscador. El buscador suele acertar con un punto concreto
 * ("Sitycleta Santa Catalina", "Estación San Telmo") y su nombre despista;
 * el municipio, en cambio, delata si se ha ido a otra isla ("Santa Catalina,
 * La Guancha").
 */
export function shownPlace(asked, found) {
  const [head = "", ...rest] = asked
    .split(",")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const name = tidyCase(head) || found.label;
  const areas = found.areas || [];
  const town = areas.length > 0
    ? areas.find((area) => placeKey(area) !== placeKey(name))
    : rest.map(tidyCase).join(", ");
  return town && !placeKey(name).includes(placeKey(town)) ? `${name}, ${town}` : name;
}

async function findPlace(text, focus, spend) {
  // El foco se redondea a ~10 km: dos personas del mismo barrio comparten
  // la respuesta.
  const key = `${placeKey(text)}|${focus ? `${focus.lat.toFixed(1)},${focus.lng.toFixed(1)}` : ""}`;
  const cached = recall(places, key, PLACE_TTL_MS);
  if (cached !== undefined) return cached;

  spend();
  const found = await geocode(text, { focus });
  // Lo que no se encuentra no se guarda: puede ser una errata de un momento.
  if (found) remember(places, key, found, MAX_PLACES);
  return found;
}

async function findRoute(from, to, spend) {
  const key = [from.lat, from.lng, to.lat, to.lng].map((n) => n.toFixed(4)).join(",");
  const cached = recall(routes, key, ROUTE_TTL_MS);
  if (cached) return cached;

  spend();
  const route = await drivingRoute(from, to);
  const value = { ...route, points: simplifyRoute(route.points, SIMPLIFY_KM) };
  remember(routes, key, value, MAX_ROUTES);
  return value;
}

/** El centro de las gasolineras de una provincia: foco si no hay GPS. */
async function provinceCentre(provinceId) {
  if (!provinceId) return null;
  const points = (await stationPoints()).filter((p) => p.provinceId === provinceId);
  if (points.length === 0) return null;
  const sum = points.reduce((acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lng }), { lat: 0, lng: 0 });
  return { lat: sum.lat / points.length, lng: sum.lng / points.length };
}

/**
 * `from`: {lat, lng} (tu posición) o {place}. `to`: {place} o {lat, lng}.
 * `provinceId`: la zona elegida en el buscador, para desempatar lugares
 * cuando no hay GPS.
 */
export async function searchAlongRoute({ from, to, provinceId } = {}) {
  const spend = quota();

  let origin;
  if (from.place) {
    const focus = await provinceCentre(provinceId).catch(() => null);
    const found = await findPlace(from.place, focus, spend);
    if (!found) throw new PlaceNotFoundError(from.place);
    origin = { ...found, label: shownPlace(from.place, found) };
  } else {
    origin = { label: "Tu ubicación", lat: from.lat, lng: from.lng };
  }

  let destination;
  if (to.place) {
    // El destino se busca cerca del origen: quien sale de San Telmo va a la
    // Santa Catalina de Las Palmas, no a la de Palma.
    const found = await findPlace(to.place, origin, spend);
    if (!found) throw new PlaceNotFoundError(to.place);
    destination = { ...found, label: shownPlace(to.place, found) };
  } else {
    destination = { label: "Destino", lat: to.lat, lng: to.lng };
  }

  if (haversineKm(origin.lat, origin.lng, destination.lat, destination.lng) < SAME_PLACE_KM) {
    throw new SamePlaceError();
  }

  const route = await findRoute(origin, destination, spend);
  const index = buildRouteIndex(route.points);

  // Qué provincias toca el trayecto: con el índice de toda España (en memoria
  // y sin precios) y después las provincias con precios al día.
  let allStations;
  try {
    allStations = await stationPoints();
  } catch (error) {
    throw new RoutingProviderError(`Sin índice de estaciones: ${error.message}`);
  }
  const provinceIds = new Set();
  for (const point of allStations) {
    if (distanceToRoute(index, point.lat, point.lng, MAX_CORRIDOR_KM)) {
      provinceIds.add(point.provinceId);
    }
  }

  const loaded = await Promise.allSettled(
    [...provinceIds].map((id) => fetchStationsCached(id)),
  );
  const ok = loaded.filter((r) => r.status === "fulfilled").map((r) => r.value);
  if (provinceIds.size > 0 && ok.length === 0) {
    throw new RoutingProviderError("No se han podido cargar las gasolineras del trayecto");
  }

  const stations = [];
  for (const { stations: list } of ok) {
    for (const station of list) {
      const near = distanceToRoute(index, station.lat, station.lng, MAX_CORRIDOR_KM);
      if (near) {
        stations.push({
          ...station,
          routeKm: round(near.routeKm, 2),
          alongKm: round(near.alongKm, 1),
        });
      }
    }
  }

  return {
    route: {
      from: { label: origin.label, lat: origin.lat, lng: origin.lng },
      to: { label: destination.label, lat: destination.lat, lng: destination.lng },
      distanceKm: round(route.distanceKm, 1),
      durationMin: Math.round(route.durationMin),
      points: route.points.map(([lat, lng]) => [round(lat, 5), round(lng, 5)]),
    },
    stations,
    maxKm: MAX_CORRIDOR_KM,
    // La copia más vieja manda: si alguna provincia viene de respaldo, el
    // aviso de precios atrasados tiene que salir.
    fetchedAt: ok.length ? Math.min(...ok.map((r) => r.fetchedAt)) : Date.now(),
    stale: ok.some((r) => r.stale),
    partial: ok.length < provinceIds.size,
  };
}
