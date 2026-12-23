// Códigos con los que server/routes/google.js vuelve a /login. El texto se
// elige aquí y nunca sale de la URL: así nadie puede escribir en la página un
// mensaje suyo con un enlace preparado.
const MESSAGES = {
  cancelado: "Has cancelado la entrada con Google. Puedes volver a intentarlo.",
  caducado: "La entrada con Google ha caducado. Vuelve a pulsar el botón.",
  "sin-verificar":
    "Google no ha confirmado que ese email sea tuyo. Entra con email y contraseña.",
  desactivada: "Esta cuenta está desactivada.",
  "otra-cuenta":
    "Tu cuenta de Tanke está enlazada con otra cuenta de Google. Entra con esa o con tu contraseña.",
  limite: "Demasiados intentos. Espera un minuto.",
  "no-disponible": "Ahora mismo no se puede entrar con Google. Usa tu email y contraseña.",
};

export function googleErrorMessage(code) {
  if (!code) return "";
  return Object.hasOwn(MESSAGES, code)
    ? MESSAGES[code]
    : "No se ha podido entrar con Google. Inténtalo de nuevo.";
}
