import { createHash } from "node:crypto";
import cookieParser from "cookie-parser";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Recorrido completo de entrar con Google por HTTP: la ida, la vuelta y lo que
// queda en la base. Google es de mentira pero comprueba lo mismo que el de
// verdad: que el código sea suyo, de un solo uso, con el mismo redirect_uri y
// con el verificador del PKCE. Prisma es una tabla en memoria con los índices
// únicos que importan aquí.
const db = vi.hoisted(() => {
  const state = { user: [], session: [], passwordReset: [], emailVerification: [] };
  const UNIQUE = { user: ["email", "googleId"], session: ["tokenHash"] };
  let seq = 0;

  const same = (value, expected) => {
    if (expected && typeof expected === "object" && !(expected instanceof Date)) {
      if ("not" in expected) return value !== expected.not;
      if ("gt" in expected) return value > expected.gt;
      if ("lt" in expected) return value < expected.lt;
    }
    return value === expected;
  };
  const matches = (row, where) =>
    Object.entries(where).every(([key, expected]) =>
      key === "NOT" ? !matches(row, expected) : same(row[key], expected),
    );

  function table(name) {
    const rows = () => state[name];
    const withUser = (row, include) =>
      row && include?.user
        ? { ...row, user: state.user.find((u) => u.id === row.userId) }
        : row && { ...row };
    const checkUnique = (data, id) => {
      for (const key of UNIQUE[name] || []) {
        if (data[key] == null) continue;
        if (rows().some((row) => row.id !== id && row[key] === data[key])) {
          throw Object.assign(new Error(`Unique ${key}`), { code: "P2002" });
        }
      }
    };
    return {
      async findUnique({ where, include }) {
        return withUser(rows().find((row) => matches(row, where)), include) || null;
      },
      async findFirst({ where }) {
        return rows().find((row) => matches(row, where)) || null;
      },
      async create({ data }) {
        checkUnique(data);
        const row = { id: `${name}-${++seq}`, createdAt: new Date(), usedAt: null, ...data };
        if (name === "user") {
          row.role ??= "user";
          row.active ??= true;
          row.googleId ??= null;
        }
        rows().push(row);
        return { ...row };
      },
      async update({ where, data }) {
        const row = rows().find((r) => matches(r, where));
        checkUnique(data, row.id);
        Object.assign(row, data);
        return { ...row };
      },
      async delete({ where }) {
        state[name] = rows().filter((row) => !matches(row, where));
      },
      async deleteMany({ where }) {
        const before = rows().length;
        state[name] = rows().filter((row) => !matches(row, where));
        return { count: before - rows().length };
      },
    };
  }

  const prisma = {
    state,
    reset() {
      for (const key of Object.keys(state)) state[key] = [];
    },
    $transaction: (fn) => fn(prisma),
    user: table("user"),
    session: table("session"),
    passwordReset: table("passwordReset"),
    emailVerification: table("emailVerification"),
  };
  return prisma;
});

vi.mock("../../db.js", () => ({ prisma: db, requireDb: (_req, _res, next) => next() }));
vi.mock("../../lib/mailer.js", async (importOriginal) => ({
  ...(await importOriginal()),
  sendEmail: vi.fn(async () => ({ delivered: true })),
}));

import { attachUser, hashPassword } from "../../lib/auth.js";
import { registerAuthRoutes } from "../auth.js";
import { registerGoogleRoutes } from "../google.js";
import { registerMetaRoutes } from "../meta.js";
import { googleErrorMessage } from "../../../src/lib/googleErrors.js";

const APP_URL = "https://tanke.test";
const CLAVE_ANA = "clave-de-prueba-larga";
const CLAVE_NUEVA = "una-clave-decente-2026";
const GOOGLE_ANA = {
  sub: "google-ana",
  email: "ana@example.com",
  email_verified: true,
  name: "Ana de Google",
};

const realFetch = globalThis.fetch;
const google = {
  codes: new Map(),
  issued: 0,
  // La persona elige cuenta: Google guarda el reto y vuelve con un código.
  approve(location, person) {
    const url = new URL(location);
    const code = `codigo-${++google.issued}`;
    google.codes.set(code, { params: url.searchParams, person });
    return `/api/auth/google/callback?${new URLSearchParams({
      code,
      state: url.searchParams.get("state"),
    })}`;
  },
  token(body) {
    const grant = google.codes.get(body.get("code"));
    google.codes.delete(body.get("code"));
    const challenge = createHash("sha256")
      .update(body.get("code_verifier") || "")
      .digest("base64url");
    const ok =
      grant &&
      body.get("client_secret") === "de-prueba" &&
      body.get("redirect_uri") === grant.params.get("redirect_uri") &&
      challenge === grant.params.get("code_challenge");
    if (!ok) return { ok: false, status: 400, json: async () => ({ error: "invalid_grant" }) };
    const claims = {
      iss: "https://accounts.google.com",
      aud: grant.params.get("client_id"),
      exp: Math.floor(Date.now() / 1000) + 3600,
      nonce: grant.params.get("nonce"),
      ...grant.person,
    };
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    return { ok: true, status: 200, json: async () => ({ id_token: `x.${payload}.x` }) };
  },
};

let server;
let base;
let ip = 0;

// Un navegador: guarda sus cookies y no sigue las redirecciones solo. Cada uno
// llega desde su IP para no gastar el límite de intentos de los demás.
function browser() {
  const jar = new Map();
  const from = `10.0.${Math.floor(++ip / 250)}.${ip % 250}`;
  return {
    jar,
    async open(path, { method = "GET", body } = {}) {
      const res = await realFetch(base + path, {
        method,
        redirect: "manual",
        headers: {
          "x-forwarded-for": from,
          cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      for (const line of res.headers.getSetCookie()) {
        const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
        if (value) jar.set(name, value);
        else jar.delete(name);
      }
      return {
        status: res.status,
        location: res.headers.get("location"),
        cookies: res.headers.getSetCookie(),
        data: await res.json().catch(() => null),
      };
    },
    async enter(person, next) {
      const start = await this.open(
        `/api/auth/google${next ? `?next=${encodeURIComponent(next)}` : ""}`,
      );
      return this.open(google.approve(start.location, person));
    },
    async me() {
      return (await this.open("/api/auth/me")).data.user;
    },
  };
}

function errorIn(location) {
  const url = new URL(location, APP_URL);
  expect(url.pathname).toBe("/login");
  return url.searchParams.get("google");
}

let passwordHash;
async function addAna(extra = {}) {
  passwordHash ??= await hashPassword(CLAVE_ANA);
  return db.user.create({
    data: {
      email: "ana@example.com",
      name: "Ana",
      passwordHash,
      emailVerifiedAt: new Date(),
      ...extra,
    },
  });
}

function agedSessions(minutes) {
  for (const session of db.state.session) {
    session.createdAt = new Date(Date.now() - minutes * 60_000);
  }
}

beforeAll(async () => {
  vi.stubGlobal("fetch", async (url, options) => {
    if (String(url) === "https://oauth2.googleapis.com/token") return google.token(options.body);
    if (String(url).startsWith("https://api.pwnedpasswords.com/")) {
      return { ok: true, text: async () => "" };
    }
    throw new Error(`Petición inesperada a ${url}`);
  });
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api", attachUser);
  registerMetaRoutes(app);
  registerAuthRoutes(app);
  registerGoogleRoutes(app);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  db.reset();
  google.codes.clear();
  vi.stubEnv("APP_URL", APP_URL);
  vi.stubEnv("GOOGLE_CLIENT_ID", "cliente-de-prueba");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "de-prueba");
});

describe("sin credenciales", () => {
  it("no se anuncia y sus rutas devuelven a /login", async () => {
    expect((await browser().open("/api/meta")).data.google).toBe(true);
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
    expect((await browser().open("/api/meta")).data.google).toBe(false);
    for (const path of ["/api/auth/google", "/api/auth/google/callback?code=x&state=y"]) {
      const res = await browser().open(path);
      expect(errorIn(res.location)).toBe("no-disponible");
    }
  });
});

describe("a qué cuenta entra", () => {
  it("sin cuenta previa crea una verificada y sin contraseña, y la siguiente vez entra en ella", async () => {
    const ana = browser();
    const res = await ana.enter(GOOGLE_ANA, "/admin");
    expect(res.location).toBe("/admin");
    expect(await ana.me()).toMatchObject({
      email: "ana@example.com",
      name: "Ana de Google",
      role: "user",
      emailVerified: true,
      hasPassword: false,
    });

    await browser().enter({ ...GOOGLE_ANA, email: "ana.cambiada@example.com" });
    expect(db.state.user).toHaveLength(1);
    expect(db.state.user[0].email).toBe("ana@example.com");
  });

  it("con el email ya confirmado enlaza la cuenta y conserva su contraseña y sus sesiones", async () => {
    const user = await addAna();
    const movil = browser();
    await movil.open("/api/auth/login", {
      method: "POST",
      body: { email: "ana@example.com", password: CLAVE_ANA },
    });

    const ana = browser();
    expect((await ana.enter({ ...GOOGLE_ANA, email: "Ana@Example.com" })).location).toBe("/cuenta");
    expect(db.state.user).toHaveLength(1);
    expect(await ana.me()).toMatchObject({ id: user.id, name: "Ana", hasPassword: true });
    expect(await movil.me()).toMatchObject({ id: user.id });
  });

  it("con el email sin confirmar se queda la cuenta y cierra lo que abriera otra persona", async () => {
    const user = await addAna({ emailVerifiedAt: null });
    const intruso = browser();
    const credenciales = { email: "ana@example.com", password: CLAVE_ANA };
    await intruso.open("/api/auth/login", { method: "POST", body: credenciales });
    await intruso.open("/api/auth/me", {
      method: "PATCH",
      body: { name: "Ana", email: "intruso@example.com", password: CLAVE_ANA },
    });
    await db.passwordReset.create({ data: { userId: user.id, tokenHash: "t" } });
    expect(db.state.emailVerification).toHaveLength(1);

    const ana = browser();
    const res = await ana.enter(GOOGLE_ANA, "/");
    expect(res.location).toBe("/cuenta?tab=ajustes&aviso=clave-anulada");
    expect(await ana.me()).toMatchObject({
      id: user.id,
      emailVerified: true,
      hasPassword: false,
    });

    expect(await intruso.me()).toBeNull();
    const again = await intruso.open("/api/auth/login", { method: "POST", body: credenciales });
    expect(again.status).toBe(401);
    expect(db.state.passwordReset).toHaveLength(0);
    expect(db.state.emailVerification).toHaveLength(0);
  });

  it("no acepta un email que Google no haya verificado, ni para crear ni para enlazar", async () => {
    await addAna();
    for (const email of ["ana@example.com", "nueva@example.com"]) {
      for (const email_verified of [false, undefined, "true"]) {
        const quien = browser();
        const res = await quien.enter({ ...GOOGLE_ANA, email, email_verified });
        expect(errorIn(res.location)).toBe("sin-verificar");
        expect(await quien.me()).toBeNull();
      }
    }
    expect(db.state.user).toHaveLength(1);
    expect(db.state.user[0].googleId).toBeNull();
  });

  it("no entra en una cuenta desactivada ni en una enlazada con otro Google", async () => {
    const user = await addAna({ googleId: "google-de-otra-persona" });
    expect(errorIn((await browser().enter(GOOGLE_ANA)).location)).toBe("otra-cuenta");

    for (const googleId of [null, GOOGLE_ANA.sub]) {
      await db.user.update({ where: { id: user.id }, data: { googleId, active: false } });
      expect(errorIn((await browser().enter(GOOGLE_ANA)).location)).toBe("desactivada");
    }
    expect(db.state.session).toHaveLength(0);
  });

  it("dos altas a la vez acaban en la misma cuenta", async () => {
    const results = await Promise.all([
      browser().enter(GOOGLE_ANA),
      browser().enter(GOOGLE_ANA),
      browser().enter(GOOGLE_ANA),
    ]);
    expect(results.map((r) => r.location)).toEqual(["/cuenta", "/cuenta", "/cuenta"]);
    expect(db.state.user).toHaveLength(1);
  });

  it("si otra pestaña crea la cuenta justo antes, entra en esa", async () => {
    const create = db.user.create;
    vi.spyOn(db.user, "create").mockImplementationOnce(async (args) => {
      await create(args);
      return create(args);
    });
    const ana = browser();
    expect((await ana.enter(GOOGLE_ANA)).location).toBe("/cuenta");
    expect(db.state.user).toHaveLength(1);
    expect(await ana.me()).toMatchObject({ email: "ana@example.com" });
  });
});

describe("vueltas que no valen", () => {
  it("sin el state de este navegador no abre sesión", async () => {
    const atacante = browser();
    const start = await atacante.open("/api/auth/google");
    const callback = google.approve(start.location, { ...GOOGLE_ANA, sub: "google-atacante" });

    // El enlace del atacante abierto por otra persona, con y sin intento propio.
    const victima = browser();
    expect(errorIn((await victima.open(callback)).location)).toBe("caducado");
    await victima.open("/api/auth/google");
    expect(errorIn((await victima.open(callback)).location)).toBe("caducado");
    expect(await victima.me()).toBeNull();
    expect(db.state.user).toHaveLength(0);
  });

  it("la misma vuelta no sirve dos veces", async () => {
    const ana = browser();
    const start = await ana.open("/api/auth/google");
    const callback = google.approve(start.location, GOOGLE_ANA);
    expect((await ana.open(callback)).location).toBe("/cuenta");
    expect(errorIn((await ana.open(callback)).location)).toBe("caducado");
  });

  it("un código robado no vale sin el verificador del navegador que lo pidió", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const ana = browser();
    const start = await ana.open("/api/auth/google");
    const code = new URL(google.approve(start.location, GOOGLE_ANA), APP_URL).searchParams.get("code");

    const ladron = browser();
    const suyo = await ladron.open("/api/auth/google");
    const state = new URL(suyo.location).searchParams.get("state");
    const res = await ladron.open(`/api/auth/google/callback?code=${code}&state=${state}`);
    expect(errorIn(res.location)).toBe("fallo");
    expect(await ladron.me()).toBeNull();
  });

  it("cancelar en Google vuelve a /login con el destino que se pidió", async () => {
    const ana = browser();
    const start = await ana.open("/api/auth/google?next=/admin");
    const state = new URL(start.location).searchParams.get("state");
    const res = await ana.open(`/api/auth/google/callback?error=access_denied&state=${state}`);
    expect(errorIn(res.location)).toBe("cancelado");
    expect(new URL(res.location, APP_URL).searchParams.get("next")).toBe("/admin");
  });

  it("el destino no puede ser otra web", async () => {
    for (const next of ["https://otra.com", "//otra.com", "/\\otra.com"]) {
      expect((await browser().enter(GOOGLE_ANA, next)).location).toBe("/cuenta");
    }
  });

  it("pasado el límite vuelve a /login en vez de enseñar un JSON", async () => {
    const insistente = browser();
    let last;
    for (let i = 0; i < 21; i += 1) last = await insistente.open("/api/auth/google");
    expect(last.status).toBe(302);
    expect(errorIn(last.location)).toBe("limite");
  });

  it("todos los códigos de error tienen su texto", () => {
    const generic = googleErrorMessage("fallo");
    for (const code of [
      "cancelado",
      "caducado",
      "sin-verificar",
      "desactivada",
      "otra-cuenta",
      "limite",
      "no-disponible",
    ]) {
      expect(googleErrorMessage(code)).not.toBe(generic);
    }
    expect(googleErrorMessage("<b>inventado</b>")).toBe(generic);
    expect(googleErrorMessage("constructor")).toBe(generic);
    expect(googleErrorMessage(null)).toBe("");
  });
});

describe("cookies", () => {
  it("la del intento es httpOnly, Lax, corta y solo de estas rutas; en producción, Secure", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { cookies } = await browser().open("/api/auth/google");
    expect(cookies).toHaveLength(1);
    for (const attribute of [
      /; HttpOnly/,
      /; SameSite=Lax/,
      /; Secure/,
      /; Path=\/api\/auth\/google/,
      /; Max-Age=600/,
    ]) {
      expect(cookies[0]).toMatch(attribute);
    }
  });

  it("volver a entrar sustituye la sesión del navegador", async () => {
    const ana = browser();
    await ana.enter(GOOGLE_ANA);
    await ana.enter(GOOGLE_ANA);
    expect(db.state.session).toHaveLength(1);
  });
});

describe("cuenta sin contraseña", () => {
  it("no se puede entrar con ninguna contraseña, y el error no lo delata", async () => {
    await browser().enter(GOOGLE_ANA);
    const login = (email, password) =>
      browser().open("/api/auth/login", { method: "POST", body: { email, password } });
    const suya = await login("ana@example.com", "null");
    const nadie = await login("nadie@example.com", "null");
    expect(suya.status).toBe(401);
    expect(suya.data).toEqual(nadie.data);
  });

  it("recién entrada puede crear contraseña y usarla después", async () => {
    const ana = browser();
    await ana.enter(GOOGLE_ANA);
    const created = await ana.open("/api/auth/password", {
      method: "POST",
      body: { newPassword: CLAVE_NUEVA },
    });
    expect(created.status).toBe(200);
    expect(created.data.user.hasPassword).toBe(true);

    const res = await browser().open("/api/auth/login", {
      method: "POST",
      body: { email: "ana@example.com", password: CLAVE_NUEVA },
    });
    expect(res.status).toBe(200);
    // Desde ese momento, cambiarla vuelve a pedir la actual.
    const sinActual = await ana.open("/api/auth/password", {
      method: "POST",
      body: { newPassword: "otra-clave-decente-2026" },
    });
    expect(sinActual.status).toBe(401);
  });

  it("con una sesión de hace rato, contraseña, email y baja piden volver a Google", async () => {
    const ana = browser();
    await ana.enter(GOOGLE_ANA);
    agedSessions(11);

    const pasos = [
      ["/api/auth/password", { method: "POST", body: { newPassword: CLAVE_NUEVA } }],
      ["/api/auth/me", { method: "PATCH", body: { name: "Ana", email: "otra@example.com" } }],
      ["/api/auth/me", { method: "DELETE", body: {} }],
    ];
    for (const [path, options] of pasos) {
      const res = await ana.open(path, options);
      expect(res.status).toBe(403);
      expect(res.data.code).toBe("reauth");
    }
    expect(db.state.user).toHaveLength(1);
    expect(db.state.emailVerification).toHaveLength(0);

    // La ida a Google propone la misma cuenta; al volver, la baja funciona.
    const start = await ana.open("/api/auth/google");
    expect(new URL(start.location).searchParams.get("login_hint")).toBe("ana@example.com");
    await ana.open(google.approve(start.location, GOOGLE_ANA));
    expect((await ana.open("/api/auth/me", { method: "DELETE", body: {} })).status).toBe(200);
    expect(db.state.user).toHaveLength(0);
  });

  it("quien tiene contraseña la sigue necesitando para la baja, aunque acabe de entrar con Google", async () => {
    await addAna();
    const ana = browser();
    await ana.enter(GOOGLE_ANA);
    expect((await ana.open("/api/auth/me", { method: "DELETE", body: {} })).status).toBe(401);
    const res = await ana.open("/api/auth/me", {
      method: "DELETE",
      body: { password: CLAVE_ANA },
    });
    expect(res.status).toBe(200);
  });
});
