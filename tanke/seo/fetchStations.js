/**
 * Las landings SEO comparten la caché y el normalizador del resto de la app.
 * Antes este fichero repetía la descarga, el parseo y una segunda caché de 10
 * minutos, así que una landing y el buscador pedían lo mismo al Ministerio por
 * separado y podían enseñar precios distintos.
 */
import { fetchStationsCached } from "../server/lib/stations.js";
import { needsStaleNotice } from "../shared/staleNotice.js";

/**
 * Estaciones de la provincia y, si el Ministerio no responde y la copia ya es
 * vieja (`needsStaleNotice`), desde cuándo son los precios (`staleAt`, en ms)
 * para que la landing no los venda como de hoy.
 */
export async function fetchStations(provinceId = "35") {
  const { stations, stale, fetchedAt } = await fetchStationsCached(provinceId);
  return { stations, staleAt: needsStaleNotice({ stale, fetchedAt }) ? fetchedAt : null };
}

export function cheapest(stations, priceKey, limit = 12) {
  return [...stations]
    .filter((s) => s[priceKey] > 0)
    .sort((a, b) => a[priceKey] - b[priceKey])
    .slice(0, limit);
}

export function averagePrice(stations, priceKey) {
  const prices = stations.map((s) => s[priceKey]).filter((p) => p > 0);
  if (prices.length === 0) return 0;
  return prices.reduce((a, b) => a + b, 0) / prices.length;
}
