/**
 * Utilidades del modo ruta del buscador: cuánto puede apartarse una
 * gasolinera del trayecto y cómo se cuenta un viaje.
 *
 * El servidor devuelve las gasolineras a menos de 5 km de la ruta, cada una
 * con `routeKm` (distancia en línea recta al trazado) y `alongKm` (a qué
 * altura del viaje queda). La distancia que elige la persona se aplica aquí,
 * sin volver a preguntar al servidor.
 */

export const ROUTE_KM_MIN = 0.5;
export const ROUTE_KM_MAX = 5;
export const ROUTE_KM_STEP = 0.5;
// En ciudad, 1 km ya son unos minutos de desvío; en carretera, las de
// autovía quedan a cero. Se puede ampliar con el control del panel.
export const DEFAULT_ROUTE_KM = 1;

const shortKm = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });

/** "0,5", "1", "2,5": sin el ",0" que pondría formatKm. */
export const formatRouteKm = (km) => shortKm.format(km);

/** La distancia guardada, si es válida; si no, la de por defecto. */
export function readRouteKm(saved) {
  const km = Number(saved);
  return Number.isFinite(km) && km >= ROUTE_KM_MIN && km <= ROUTE_KM_MAX
    ? Math.round(km / ROUTE_KM_STEP) * ROUTE_KM_STEP
    : DEFAULT_ROUTE_KM;
}

/** "7 min", "1 h 25 min", "3 h". */
export function formatDuration(minutes) {
  const total = Math.max(1, Math.round(minutes));
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/**
 * Las gasolineras que no se apartan más de `maxKm` del trayecto. Compara la
 * distancia redondeada a 100 m, la que enseña la tarjeta: una a 0,52 km sale
 * como "0,5 km de la ruta" y no puede faltar con el límite en 0,5.
 */
export function stationsWithinRoute(stations, maxKm) {
  return stations.filter((station) => Math.round(station.routeKm * 10) / 10 <= maxKm);
}
