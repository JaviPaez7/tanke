/**
 * Cuándo se avisa de que los precios son de una copia guardada.
 *
 * El Ministerio falla a ratos y la mayoría de las gasolineras no cambia de
 * precio todos los días: avisar por una copia de minutos alarma sin motivo.
 * Lo leen el buscador y las landings, para que no digan cosas distintas.
 */
export const STALE_NOTICE_MS = 12 * 60 * 60 * 1000;

/** `stale` y `fetchedAt` (ms), tal como los da `fetchStationsCached`. */
export function needsStaleNotice({ stale, fetchedAt }, now = Date.now()) {
  if (!stale) return false;
  // Sin fecha no se sabe lo viejos que son: mejor avisar.
  return !fetchedAt || now - fetchedAt > STALE_NOTICE_MS;
}
