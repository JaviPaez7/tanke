/**
 * A dónde volver después de entrar. Solo rutas propias: el valor llega en la
 * URL y, sin este filtro, un enlace a /login podría acabar en otra web con la
 * sesión recién abierta. Lo usan el cliente y la vuelta de Google.
 *
 * El navegador lee "/\otra.com" como "//otra.com" y se salta tabuladores y
 * saltos de línea, así que no basta con mirar el principio.
 */
export function safeNext(value) {
  const fallback = "/cuenta";
  if (typeof value !== "string" || !value.startsWith("/")) return fallback;
  try {
    const base = "http://interna.invalid";
    const url = new URL(value, base);
    if (url.origin !== base) return fallback;
    const path = url.pathname + url.search + url.hash;
    // "/.//otra.com" se normaliza a "//otra.com": el resultado también cuenta.
    return path.startsWith("//") ? fallback : path;
  } catch {
    return fallback;
  }
}
