import { prisma, requireDb } from "../db.js";
import {
  SESSION_COOKIE,
  cookieOptions,
  createSession,
  destroySession,
  rateLimit,
  safeEqual,
  wrap,
} from "../lib/auth.js";
import {
  exchangeGoogleCode,
  googleAuthUrl,
  isGoogleEnabled,
  newGoogleAttempt,
} from "../lib/google.js";
import { GoogleAccountError, userForGoogleProfile } from "../lib/googleAccount.js";
import { safeNext } from "../../shared/safeNext.js";

const ATTEMPT_COOKIE = "tanke_google";
const ATTEMPT_MINUTES = 10;

// Dura lo que se tarda en elegir cuenta y solo viaja a estas dos rutas. Lax, y
// no Strict: la vuelta es una navegación que empieza en accounts.google.com.
function attemptCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/auth/google",
    maxAge: ATTEMPT_MINUTES * 60 * 1000,
  };
}

function readAttempt(req) {
  try {
    const attempt = JSON.parse(req.cookies?.[ATTEMPT_COOKIE] || "null");
    return attempt?.state && attempt.nonce && attempt.verifier ? attempt : null;
  } catch {
    return null;
  }
}

// Estas rutas se abren navegando, así que los fallos vuelven a /login con un
// código (los textos están en src/lib/googleErrors.js) y no con un JSON.
function backToLogin(res, code, next) {
  const params = new URLSearchParams({ google: code });
  const target = safeNext(next);
  if (target !== "/cuenta") params.set("next", target);
  res.redirect(`/login?${params}`);
}

const limit = () =>
  rateLimit({ max: 20, onLimit: (_req, res) => backToLogin(res, "limite") });

function noStore(_req, res, next) {
  res.set("Cache-Control", "no-store");
  next();
}

export function registerGoogleRoutes(app) {
  app.get("/api/auth/google", requireDb, noStore, limit(), (req, res) => {
    const next = safeNext(req.query?.next);
    if (!isGoogleEnabled()) return backToLogin(res, "no-disponible", next);

    const attempt = newGoogleAttempt();
    res.cookie(ATTEMPT_COOKIE, JSON.stringify({ ...attempt, next }), attemptCookieOptions());
    // Con sesión abierta se vuelve a Google para confirmar un paso delicado
    // (ver confirmsIdentity): se propone la misma cuenta.
    res.redirect(googleAuthUrl(attempt, { loginHint: req.user?.email }));
  });

  app.get(
    "/api/auth/google/callback",
    requireDb,
    noStore,
    limit(),
    wrap(async (req, res) => {
      const attempt = readAttempt(req);
      // Un solo uso, salga como salga.
      res.clearCookie(ATTEMPT_COOKIE, { ...attemptCookieOptions(), maxAge: 0 });
      if (!isGoogleEnabled()) return backToLogin(res, "no-disponible");

      // El `state` va lo primero: sin él, cualquiera podría mandar a otra
      // persona un enlace que la dejara dentro de una cuenta que no es suya.
      if (!attempt || !safeEqual(String(req.query?.state || ""), attempt.state)) {
        return backToLogin(res, "caducado", attempt?.next);
      }
      if (req.query?.error) {
        const code = req.query.error === "access_denied" ? "cancelado" : "fallo";
        return backToLogin(res, code, attempt.next);
      }

      try {
        const profile = await exchangeGoogleCode({
          code: String(req.query?.code || ""),
          nonce: attempt.nonce,
          verifier: attempt.verifier,
        });
        const { user, outcome } = await userForGoogleProfile(prisma, profile);

        // La sesión que hubiera en este navegador se sustituye, no se acumula.
        await destroySession(req.cookies?.[SESSION_COOKIE]);
        const token = await createSession(user.id);
        res.cookie(SESSION_COOKIE, token, cookieOptions());
        // Si se ha anulado la contraseña anterior, hay que contarlo.
        res.redirect(
          outcome === "claimed"
            ? "/cuenta?tab=ajustes&aviso=clave-anulada"
            : safeNext(attempt.next),
        );
      } catch (error) {
        if (error instanceof GoogleAccountError) {
          return backToLogin(res, error.code, attempt.next);
        }
        console.error("Entrar con Google:", error.message);
        backToLogin(res, "fallo", attempt.next);
      }
    }),
  );
}
