import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  exchangeGoogleCode,
  googleAuthUrl,
  isGoogleEnabled,
  newGoogleAttempt,
} from "../google.js";

const NOW = Date.UTC(2026, 11, 23, 12);
const attempt = { code: "codigo", nonce: "nonce-1", verifier: "verificador" };

const goodClaims = {
  iss: "https://accounts.google.com",
  aud: "cliente-1",
  exp: NOW / 1000 + 3600,
  nonce: "nonce-1",
  sub: "g-1",
  email: "Ana@Example.com",
  email_verified: true,
  name: "Ana",
};

function idToken(claims) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256" })}.${part(claims)}.firma`;
}

function google(claims, { status = 200, body } = {}) {
  return vi.fn(async () => ({
    ok: status < 400,
    status,
    json: async () => body ?? { id_token: idToken(claims) },
  }));
}

const exchange = (fetchImpl) => exchangeGoogleCode(attempt, { fetchImpl, now: NOW });

beforeEach(() => {
  vi.stubEnv("GOOGLE_CLIENT_ID", " cliente-1 ");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "de-prueba");
  vi.stubEnv("APP_URL", "https://tanke.test/");
});
afterEach(() => vi.unstubAllEnvs());

describe("credenciales de Google", () => {
  it("hacen falta las dos", () => {
    expect(isGoogleEnabled()).toBe(true);
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "  ");
    expect(isGoogleEnabled()).toBe(false);
  });
});

describe("ida a Google", () => {
  it("cada intento lleva valores nuevos y manda el reto, no el verificador", () => {
    const first = newGoogleAttempt();
    const second = newGoogleAttempt();
    expect(first.state).not.toBe(second.state);
    expect(first.verifier.length).toBeGreaterThanOrEqual(43);

    const url = new URL(googleAuthUrl(first));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("client_id")).toBe("cliente-1");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://tanke.test/api/auth/google/callback",
    );
    expect(url.searchParams.get("state")).toBe(first.state);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.href).not.toContain(first.verifier);
  });
});

describe("vuelta de Google", () => {
  it("devuelve la identidad con el email normalizado", async () => {
    const fetchImpl = google(goodClaims);
    expect(await exchange(fetchImpl)).toEqual({
      googleId: "g-1",
      email: "ana@example.com",
      emailVerified: true,
      name: "Ana",
    });
    const [url, { body }] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://oauth2.googleapis.com/token");
    expect(body.get("code_verifier")).toBe("verificador");
  });

  it("solo cuenta como verificado un true de verdad", async () => {
    for (const value of [false, undefined, "false", "true", 1]) {
      const profile = await exchange(google({ ...goodClaims, email_verified: value }));
      expect(profile.emailVerified).toBe(false);
    }
  });

  it.each([
    ["de otro emisor", { iss: "https://otro.example" }],
    ["de otro cliente", { aud: "cliente-2" }],
    ["caducado", { exp: NOW / 1000 - 3600 }],
    ["sin caducidad", { exp: undefined }],
    ["de otro intento", { nonce: "nonce-2" }],
    ["sin nonce", { nonce: undefined }],
    ["sin sub", { sub: undefined }],
  ])("rechaza un id_token %s", async (_name, change) => {
    await expect(exchange(google({ ...goodClaims, ...change }))).rejects.toThrow();
  });

  it("si Google rechaza el código, falla sin copiar su respuesta", async () => {
    const fetchImpl = google(null, {
      status: 400,
      body: { error: "invalid_grant", error_description: "dato-privado" },
    });
    await expect(exchange(fetchImpl)).rejects.toThrow(/400 \(invalid_grant\)$/);
  });

  it("un id_token que no se puede leer es un fallo, no una sesión", async () => {
    await expect(exchange(google(null, { body: { id_token: "basura" } }))).rejects.toThrow();
  });
});
