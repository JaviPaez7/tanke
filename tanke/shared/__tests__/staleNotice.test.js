import { describe, expect, it } from "vitest";
import { needsStaleNotice } from "../staleNotice.js";

const NOW = Date.UTC(2026, 11, 18, 21, 30);
const hoursAgo = (hours) => NOW - hours * 60 * 60 * 1000;

describe("aviso de precios atrasados", () => {
  it("no avisa por una copia de 12 horas o menos", () => {
    expect(needsStaleNotice({ stale: true, fetchedAt: hoursAgo(0.2) }, NOW)).toBe(false);
    expect(needsStaleNotice({ stale: true, fetchedAt: hoursAgo(12) }, NOW)).toBe(false);
  });

  it("avisa cuando la copia pasa de 12 horas", () => {
    expect(needsStaleNotice({ stale: true, fetchedAt: hoursAgo(12.1) }, NOW)).toBe(true);
    expect(needsStaleNotice({ stale: true, fetchedAt: hoursAgo(72) }, NOW)).toBe(true);
  });

  it("no avisa si los precios son del Ministerio y sí si no se sabe la fecha", () => {
    expect(needsStaleNotice({ stale: false, fetchedAt: hoursAgo(72) }, NOW)).toBe(false);
    expect(needsStaleNotice({ stale: true, fetchedAt: null }, NOW)).toBe(true);
  });
});
