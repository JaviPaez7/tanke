/**
 * OpenRouteService (HeiGIT): busca lugares y calcula rutas en coche.
 *
 * Elegido el 16/12/2026 frente a CartoCiudad (no respeta los sentidos de
 * circulación), el servidor demo de OSRM (no vale para producción) y un
 * OSRM propio (no cabe en la RAM del VPS). Plan gratuito con clave: 2000
 * rutas y 3000 búsquedas de lugares al día.
 *
 * Todo lo que sabe del proveedor está en este fichero: cambiarlo es cambiar
 * este módulo. ORS_API_BASE permite seguirle si vuelve a mudarse (en 2026
 * pasó de api.openrouteservice.org a api.heigit.org y la antigua da 410).
 */

const DEFAULT_BASE = "https://api.heigit.org";
const TIMEOUT_MS = 10_000;
// Cuánto puede mover ORS un punto para dejarlo sobre una carretera. Un
// parque o una playa quedan lejos del vial más cercano; 350 m (lo que usa ORS
// por defecto) se queda corto con algunos.
const SNAP_RADIUS_M = 3000;

export class RoutingUnavailableError extends Error {}
export class RoutingProviderError extends Error {}
export class NoRouteError extends Error {}

export function isRoutingEnabled() {
  return Boolean(process.env.ORS_API_KEY);
}

function apiBase() {
  return (process.env.ORS_API_BASE || DEFAULT_BASE).replace(/\/+$/, "");
}

async function orsRequest(path, { body } = {}) {
  if (!isRoutingEnabled()) throw new RoutingUnavailableError();

  let response;
  try {
    response = await fetch(`${apiBase()}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: process.env.ORS_API_KEY,
        Accept: "application/json, application/geo+json",
        "User-Agent": "Tanke (+https://tanke.javistudio.dev)",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new RoutingProviderError(`OpenRouteService no responde: ${error.message}`);
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new RoutingProviderError(
      `OpenRouteService ${response.status}: ${String(data?.error?.message || data?.error || "").slice(0, 200)}`,
    );
    error.status = response.status;
    error.code = data?.error?.code;
    throw error;
  }
  return data;
}

// "Parque Santa Catalina, Las Palmas de Gran Canaria": el nombre y, si no lo
// lleva ya, el municipio. La etiqueta completa de ORS añade provincia y país.
function placeLabel(props = {}) {
  const name = props.name || props.label || "";
  const town = props.locality || props.localadmin || props.county || "";
  return town && !name.includes(town) ? `${name}, ${town}` : name;
}

// Dónde cae el resultado, de lo más concreto a lo más amplio y sin repetir:
// ["Santa Catalina", "La Guancha"] para el pueblo de Tenerife.
function placeAreas(props = {}) {
  const areas = [];
  for (const area of [props.locality, props.localadmin, props.county]) {
    const value = typeof area === "string" ? area.trim() : "";
    if (value && !areas.some((a) => a.toLowerCase() === value.toLowerCase())) areas.push(value);
  }
  return areas;
}

/**
 * El lugar de España que mejor encaja con `text`, o null. `focus` ({lat, lng})
 * desempata hacia lo cercano: hay una Santa Catalina en Las Palmas y otra en
 * Palma.
 */
export async function geocode(text, { focus } = {}) {
  const params = new URLSearchParams({
    text,
    "boundary.country": "ES",
    size: "5",
    lang: "es",
  });
  if (focus) {
    params.set("focus.point.lat", focus.lat.toFixed(4));
    params.set("focus.point.lon", focus.lng.toFixed(4));
  }

  const data = await orsRequest(`/pelias/v1/search?${params}`);
  const feature = (data?.features || []).find((f) => {
    const [lng, lat] = f?.geometry?.coordinates || [];
    return Number.isFinite(lat) && Number.isFinite(lng);
  });
  if (!feature) return null;

  const [lng, lat] = feature.geometry.coordinates;
  const props = feature.properties || {};
  return {
    label: placeLabel(props) || text,
    name: props.name || "",
    areas: placeAreas(props),
    lat,
    lng,
  };
}

/**
 * Ruta en coche de `from` a `to`. Devuelve los puntos como [lat, lng], los km
 * y los minutos. Sin carretera entre los dos (otra isla, un punto en el mar)
 * lanza NoRouteError.
 */
export async function drivingRoute(from, to) {
  let data;
  try {
    data = await orsRequest("/openrouteservice/v2/directions/driving-car/geojson", {
      body: {
        coordinates: [
          [from.lng, from.lat],
          [to.lng, to.lat],
        ],
        radiuses: [SNAP_RADIUS_M, SNAP_RADIUS_M],
        instructions: false,
      },
    });
  } catch (error) {
    // 2009: no hay ruta; 2010: no hay carretera cerca de un punto; 2004: la
    // ruta pasa del máximo. Para quien busca, las tres son "no hay ruta".
    if (error.status === 404 || [2004, 2009, 2010].includes(error.code)) {
      throw new NoRouteError(error.message);
    }
    throw error;
  }

  const feature = data?.features?.[0];
  const coordinates = feature?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length === 0) {
    throw new RoutingProviderError("OpenRouteService devolvió una ruta sin puntos");
  }

  const summary = feature.properties?.summary || {};
  return {
    points: coordinates.map(([lng, lat]) => [lat, lng]),
    distanceKm: (summary.distance || 0) / 1000,
    durationMin: (summary.duration || 0) / 60,
  };
}
