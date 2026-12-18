// El Ministerio trasladó la API de sedeaplicaciones.minetur.gob.es (503
// permanente desde el 2 de diciembre de 2026) a energia.serviciosmin.gob.es,
// con las mismas rutas y el mismo JSON. GOV_API_BASE permite cambiarla sin
// tocar código si vuelve a moverse.
const GOV_API_BASE = (
  process.env.GOV_API_BASE ||
  "https://energia.serviciosmin.gob.es/ServiciosRestCarburantes/PreciosCarburantes"
).replace(/\/+$/, "");
const GOV_URL_PROVINCE = `${GOV_API_BASE}/EstacionesTerrestres/FiltroProvincia`;
const GOV_URL_ALL = `${GOV_API_BASE}/EstacionesTerrestres/`;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

import { FUELS } from "../../shared/fuels.js";
import { provinceIds } from "../../seo/provinces.js";
export { FUELS };

// El Ministerio ignora lo que va detrás del id ("35?x=1" devuelve Las Palmas
// igual que "35"), así que sin esta lista cualquier visitante podía crear
// entradas de caché infinitas con una sola provincia y tirar el contenedor
// por memoria, además de disparar una descarga al Ministerio por cada
// variante. Solo valen los 52 códigos INE y "all".
export const VALID_STATION_IDS = new Set([...Object.values(provinceIds), "all"]);

export function isValidStationId(id) {
  return VALID_STATION_IDS.has(String(id));
}

export class InvalidProvinceError extends Error {
  constructor(id) {
    super(`Provincia no válida: ${JSON.stringify(String(id))}`);
    this.name = "InvalidProvinceError";
    this.id = String(id);
  }
}

function num(value) {
  return parseFloat(String(value || "0").replace(",", ".")) || 0;
}

// Estado del origen. Lo leen /api/health y el aviso por correo: el 2 de
// diciembre de 2026 el Ministerio cambió de host y Tanke estuvo casi dos
// semanas sin datos sin que nadie se enterase.
const govStatus = {
  lastOkAt: null,
  lastErrorAt: null,
  lastError: null,
  failingSince: null,
};

function markGovOk() {
  govStatus.lastOkAt = Date.now();
  govStatus.failingSince = null;
}

function markGovError(error) {
  const now = Date.now();
  govStatus.lastErrorAt = now;
  govStatus.lastError = String(error?.message || error).slice(0, 200);
  govStatus.failingSince ??= now;
}

/** Cuándo respondió bien el Ministerio por última vez y desde cuándo falla. */
export function govHealth(now = Date.now()) {
  return {
    ...govStatus,
    minutesSinceOk:
      govStatus.lastOkAt === null ? null : Math.round((now - govStatus.lastOkAt) / 60000),
  };
}

async function fetchGovJson(targetUrl) {
  const response = await fetch(targetUrl, {
    headers: {
      "User-Agent": BROWSER_UA,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`Gov API responded with ${response.status}`);
  }

  return response.json();
}

export async function fetchRawGas(id = "35") {
  const targetUrl =
    id === "all" ? GOV_URL_ALL : `${GOV_URL_PROVINCE}/${id}`;

  let data;
  try {
    data = await fetchGovJson(targetUrl);
  } catch (error) {
    markGovError(error);
    throw error;
  }

  // Un 200 sin estaciones tampoco es un Ministerio sano. No se lanza aquí: el
  // llamante ya decide qué hacer con una respuesta inválida.
  const list = data?.ListaEESSPrecio;
  if (Array.isArray(list) && list.length > 0) markGovOk();
  else markGovError(new Error("Respuesta del Ministerio sin estaciones"));
  return data;
}

function govDate(date) {
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${day}-${month}-${date.getUTCFullYear()}`;
}

/** Precios de una provincia en un día pasado (`date` a medianoche UTC). */
export async function fetchRawGasHist(id, date) {
  if (!isValidStationId(String(id)) || id === "all") {
    throw new InvalidProvinceError(id);
  }
  return fetchGovJson(
    `${GOV_API_BASE}/EstacionesTerrestresHist/FiltroProvincia/${govDate(date)}/${id}`,
  );
}

export function normalizeStations(rawData) {
  const list = rawData?.ListaEESSPrecio ?? rawData;
  if (!Array.isArray(list)) {
    throw new Error("Respuesta inválida del Ministerio: falta ListaEESSPrecio");
  }

  return list
    .map((station) => ({
      id: String(station.IDEESS || ""),
      name: station["Rótulo"] || "Gasolinera",
      address: station["Dirección"] || "",
      municipality: station.Municipio || "",
      province: station.Provincia || "",
      provinceId: String(station.IDProvincia || ""),
      schedule: station.Horario || "Sin horario",
      priceDiesel: num(station["Precio Gasoleo A"]),
      priceDieselPlus: num(station["Precio Nuevo Gasoleo A"]),
      price95: num(station["Precio Gasolina 95 E5"]),
      price98: num(station["Precio Gasolina 98 E5"]),
      priceGLP: num(station["Precio Gases licuados del petróleo"]),
      priceCNG: num(station["Precio Gas Natural Comprimido"]),
      lat: num(station.Latitud),
      lng: num(station["Longitud (WGS84)"]),
    }))
    .filter(
      (station) =>
        station.id && FUELS.some((fuel) => station[fuel.id] > 0),
    );
}

const CACHE_TTL_MS = 10 * 60 * 1000;
// Cuanto aguantamos sirviendo datos viejos si el Ministerio no responde. Un
// precio de hace unas horas sigue siendo util; una pantalla de error, no.
const STALE_MAX_MS = 6 * 60 * 60 * 1000;

// Con la lista blanca la caché no pasa de 53 claves; el tope es la red de
// seguridad por si algún día entra otra vía de acceso.
const MAX_CACHE_ENTRIES = 64;

// Si el Ministerio acaba de fallar y hay algo que enseñar, no se vuelve a
// preguntar hasta pasado este rato: un origen que tarda 15 s en dar timeout
// haría esperar a cada visitante.
const RETRY_AFTER_MS = 60 * 1000;

// La copia persistente se escribe como mucho una vez por hora y clave: la de
// toda España pesa varios MB.
const BACKUP_EVERY_MS = 60 * 60 * 1000;

const cache = new Map();
const pending = new Map();
const recentFailure = new Map();
const lastBackupAt = new Map();
let backupStore = null;

/**
 * Copia persistente de la última respuesta buena (en producción, Postgres).
 * Sin ella, una caída de más de STALE_MAX_MS o un reinicio dejaban la web
 * sin gasolineras. `store` = { load(key), save(key, fetchedAt, stations) }.
 */
export function setStationsBackup(store) {
  backupStore = store;
  lastBackupAt.clear();
}

function saveBackup(key, at, data) {
  if (!backupStore) return;
  if (at - (lastBackupAt.get(key) ?? -Infinity) < BACKUP_EVERY_MS) return;
  lastBackupAt.set(key, at);
  Promise.resolve()
    .then(() => backupStore.save(key, new Date(at), data))
    .catch((error) => {
      lastBackupAt.delete(key);
      console.error(`Copia de respaldo ${key}:`, error.message);
    });
}

async function loadBackup(key) {
  if (!backupStore) return null;
  try {
    const row = await backupStore.load(key);
    if (!row || !Array.isArray(row.stations) || row.stations.length === 0) return null;
    return { at: new Date(row.fetchedAt).getTime(), data: row.stations };
  } catch (error) {
    console.error(`Copia de respaldo ${key}:`, error.message);
    return null;
  }
}

async function serveFallback(key, hit, age, error) {
  if (hit && age < STALE_MAX_MS) {
    console.warn(
      `Ministerio caido (${error.message}); sirviendo copia de hace ${Math.round(age / 60000)} min`,
    );
    return { stations: hit.data, fetchedAt: hit.at, stale: true };
  }
  const saved = await loadBackup(key);
  if (saved) {
    console.warn(
      `Ministerio caido (${error.message}); sirviendo la copia guardada del ${new Date(saved.at).toISOString()}`,
    );
    return { stations: saved.data, fetchedAt: saved.at, stale: true };
  }
  throw error;
}

/** Solo para pruebas: cuantas provincias hay en memoria ahora mismo. */
export function cacheSize() {
  return cache.size;
}

function remember(key, entry) {
  cache.delete(key);
  cache.set(key, entry);
  while (cache.size > MAX_CACHE_ENTRIES) {
    cache.delete(cache.keys().next().value);
  }
}

/**
 * Estaciones de una provincia, ya normalizadas, con la caché por delante.
 *
 * Devuelve tambien cuando se descargaron y si son de respaldo, para que la
 * ruta pueda avisar al usuario en vez de hacerle creer que son de ahora.
 */
export async function fetchStationsCached(id = "35") {
  const key = String(id);
  if (!isValidStationId(key)) throw new InvalidProvinceError(key);

  const hit = cache.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;

  if (hit && age < CACHE_TTL_MS) {
    return { stations: hit.data, fetchedAt: hit.at, stale: false };
  }

  const failed = recentFailure.get(key);
  if (failed && Date.now() - failed.at < RETRY_AFTER_MS) {
    try {
      return await serveFallback(key, hit, age, failed.error);
    } catch {
      // Nada que enseñar: mejor volver a intentarlo que fallar sin preguntar.
    }
  }

  // Si entran varias peticiones a la vez comparten una sola descarga: antes
  // cada visitante abria su propia llamada al Ministerio.
  let job = pending.get(key);
  if (!job) {
    job = fetchRawGas(key)
      .then((raw) => {
        const data = normalizeStations(raw);
        if (data.length === 0) {
          throw new Error("Respuesta inválida del Ministerio: no contiene estaciones");
        }
        const at = Date.now();
        remember(key, { at, data });
        recentFailure.delete(key);
        saveBackup(key, at, data);
        return data;
      })
      .catch((error) => {
        recentFailure.set(key, { at: Date.now(), error });
        throw error;
      })
      .finally(() => pending.delete(key));
    pending.set(key, job);
  }

  try {
    const data = await job;
    return { stations: data, fetchedAt: Date.now(), stale: false };
  } catch (error) {
    return serveFallback(key, hit, age, error);
  }
}

export async function fetchNormalized(id = "35") {
  const { stations } = await fetchStationsCached(id);
  return stations;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// El listado nacional son ~11.000 estaciones y varios MB de JSON: descargarlo
// al pulsar "cerca de mí" costaba unos ocho segundos. Para saber la provincia
// solo hacen falta coordenadas y nombre, así que se guarda ese índice reducido
// y no las estaciones completas. Las provincias no se mueven: aguanta el día.
const LOCATE_TTL_MS = 24 * 60 * 60 * 1000;
// Con el Ministerio caído el índice sale del anterior o de la copia guardada,
// y se vuelve a preguntar al cabo de unos minutos.
const LOCATE_RETRY_MS = 10 * 60 * 1000;
let locateIndex = null;
let locatePending = null;

function pointsFromGov(raw) {
  const list = raw?.ListaEESSPrecio || raw;
  const points = [];

  if (Array.isArray(list)) {
    for (const station of list) {
      const provinceId = String(station.IDProvincia || "");
      const lat = num(station.Latitud);
      const lng = num(station["Longitud (WGS84)"]);
      if (!provinceId || !lat || !lng) continue;
      points.push({
        id: String(station.IDEESS || ""),
        lat,
        lng,
        provinceId,
        province: station.Provincia || "",
        municipality: station.Municipio || "",
      });
    }
  }
  return points;
}

// Las copias guardadas ya están normalizadas: mismos datos, otros nombres.
function pointsFromSaved(stations) {
  return stations
    .filter((s) => s?.provinceId && Number.isFinite(s.lat) && Number.isFinite(s.lng) && s.lat && s.lng)
    .map((s) => ({
      id: String(s.id || ""),
      lat: s.lat,
      lng: s.lng,
      provinceId: String(s.provinceId),
      province: s.province || "",
      municipality: s.municipality || "",
    }));
}

async function buildLocateIndex() {
  try {
    const raw = await fetchRawGas("all");
    const points = pointsFromGov(raw);
    // Un 200 sin estaciones no es un índice: guardarlo dejaba un día entero
    // sin saber la provincia de nadie ni qué gasolineras cruza una ruta (pasó
    // el 18/12/2026 al reiniciar mientras el Ministerio mandaba listas vacías).
    if (points.length === 0) {
      throw new Error("Respuesta inválida del Ministerio: no contiene estaciones");
    }
    const at = Date.now();
    // Renueva la copia de toda España (como mucho una vez por hora): es la
    // que sirve este índice si el Ministerio cae justo tras un reinicio.
    saveBackup("all", at, normalizeStations(raw));
    return { at, points };
  } catch (error) {
    // Las gasolineras no se mueven: vale el índice de antes o la última copia
    // guardada, aunque sea de hace días.
    const retryAt = Date.now() - LOCATE_TTL_MS + LOCATE_RETRY_MS;
    if (locateIndex?.points.length) return { at: retryAt, points: locateIndex.points };
    const saved = await loadBackup("all");
    const points = saved ? pointsFromSaved(saved.data) : [];
    if (points.length === 0) throw error;
    console.warn(
      `Índice de estaciones: ${error.message}; uso la copia guardada del ${new Date(saved.at).toISOString()}`,
    );
    return { at: retryAt, points };
  }
}

function getLocateIndex() {
  if (locateIndex && Date.now() - locateIndex.at < LOCATE_TTL_MS) {
    return Promise.resolve(locateIndex);
  }

  // Si llegan varias peticiones a la vez comparten una sola descarga.
  locatePending ??= buildLocateIndex()
    .then((index) => {
      locateIndex = index;
      return index;
    })
    .finally(() => {
      locatePending = null;
    });

  // Las estaciones no se mueven: si el Ministerio falla al renovar el índice,
  // el de ayer sigue sirviendo para saber provincias.
  return locateIndex
    ? locatePending.catch(() => locateIndex)
    : locatePending;
}

/** Se llama al arrancar para que el primer GPS del día no espere la descarga. */
export async function warmLocateIndex() {
  const { points } = await getLocateIndex();
  return points.length;
}

/**
 * Todas las estaciones de España, solo con id, coordenadas y provincia. La
 * búsqueda por ruta lo usa para saber qué provincias cruza un trayecto.
 */
export async function stationPoints() {
  const { points } = await getLocateIndex();
  return points;
}

/**
 * La estación más cercana determina la provincia del usuario. Se usa
 * `IDProvincia` del propio Ministerio en lugar del nombre ("PALMAS (LAS)"),
 * que no coincide con las claves de la app.
 */
export async function nearestStation(lat, lng) {
  const { points } = await getLocateIndex();
  let best = null;
  let bestKm = Infinity;

  for (const point of points) {
    const km = haversineKm(lat, lng, point.lat, point.lng);
    if (km < bestKm) {
      bestKm = km;
      best = point;
    }
  }

  return best ? { station: best, distanceKm: bestKm } : null;
}

export function utcDateOnly(date = new Date()) {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}
