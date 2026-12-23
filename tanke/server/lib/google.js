import { createHash, randomBytes } from "node:crypto";
import { appUrl } from "./mailer.js";

// Entrar con Google: OAuth 2.0 con código de autorización, `state`, `nonce` y
// PKCE. Aquí solo está la conversación con Google; qué cuenta de Tanke le toca
// a cada quien lo decide googleAccount.js.
//
// Se pide `openid email profile` y nada más: no se guarda ningún token, porque
// después de entrar no hay nada que pedirle a Google.

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
// Margen por si el reloj del servidor va algo desfasado.
const CLOCK_SKEW_SECONDS = 60;

export class GoogleAuthError extends Error {
  constructor(message) {
    super(message);
    this.name = "GoogleAuthError";
  }
}

function credentials() {
  return {
    clientId: String(process.env.GOOGLE_CLIENT_ID || "").trim(),
    clientSecret: String(process.env.GOOGLE_CLIENT_SECRET || "").trim(),
  };
}

export function isGoogleEnabled() {
  const { clientId, clientSecret } = credentials();
  return Boolean(clientId && clientSecret);
}

// Tiene que coincidir letra por letra con el "URI de redirección autorizado"
// del cliente de Google Cloud. Sale de APP_URL y no de la cabecera Host, que
// la manda quien hace la petición.
export function googleRedirectUri() {
  return `${appUrl()}/api/auth/google/callback`;
}

const random = () => randomBytes(32).toString("base64url");

/** Lo que hay que recordar entre la ida a Google y la vuelta. */
export function newGoogleAttempt() {
  return { state: random(), nonce: random(), verifier: random() };
}

export function googleAuthUrl({ state, nonce, verifier }, { loginHint } = {}) {
  const params = new URLSearchParams({
    client_id: credentials().clientId,
    redirect_uri: googleRedirectUri(),
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    // Sin esto, quien tiene una sola cuenta abierta entra sin ver con cuál.
    prompt: "select_account",
  });
  if (loginHint) params.set("login_hint", loginHint);
  return `${AUTH_URL}?${params}`;
}

function decodeClaims(idToken) {
  try {
    const payload = String(idToken).split(".")[1];
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) || {};
  } catch {
    throw new GoogleAuthError("id_token ilegible");
  }
}

/**
 * Cambia el código por la identidad de la persona. La firma del id_token no se
 * comprueba porque llega directo de Google por TLS y no a través del navegador
 * (OpenID Connect Core, 3.1.3.7, punto 6); lo demás sí.
 */
export async function exchangeGoogleCode(
  { code, nonce, verifier },
  { fetchImpl = fetch, now = Date.now() } = {},
) {
  const { clientId, clientSecret } = credentials();
  const res = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: googleRedirectUri(),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.id_token) {
    // Solo el código de error de Google: el cuerpo no se escribe en el log.
    throw new GoogleAuthError(`Google respondió ${res.status} (${data.error || "sin id_token"})`);
  }

  const claims = decodeClaims(data.id_token);
  if (!ISSUERS.has(claims.iss)) throw new GoogleAuthError("emisor inesperado");
  if (claims.aud !== clientId) throw new GoogleAuthError("id_token de otro cliente");
  if (!(Number(claims.exp) + CLOCK_SKEW_SECONDS > now / 1000)) {
    throw new GoogleAuthError("id_token caducado");
  }
  if (!claims.nonce || claims.nonce !== nonce) throw new GoogleAuthError("nonce distinto");
  if (!claims.sub) throw new GoogleAuthError("id_token sin sub");

  return {
    googleId: String(claims.sub),
    email: String(claims.email || "")
      .trim()
      .toLowerCase(),
    emailVerified: claims.email_verified === true,
    name: String(claims.name || "").trim(),
  };
}
