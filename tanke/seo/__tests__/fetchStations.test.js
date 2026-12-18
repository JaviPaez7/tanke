import { afterEach, describe, expect, it, vi } from "vitest";

const source = vi.hoisted(() => ({ fetchStationsCached: vi.fn() }));
vi.mock("../../server/lib/stations.js", () => source);

import { fetchStations } from "../fetchStations.js";

const HOUR = 60 * 60 * 1000;

describe("estaciones de las landings", () => {
  afterEach(() => vi.clearAllMocks());

  it("solo da la fecha de la copia si pasa de 12 horas", async () => {
    const recent = Date.now() - HOUR;
    source.fetchStationsCached.mockResolvedValueOnce({ stations: [], stale: true, fetchedAt: recent });
    expect((await fetchStations("35")).staleAt).toBeNull();

    const old = Date.now() - 13 * HOUR;
    source.fetchStationsCached.mockResolvedValueOnce({ stations: [], stale: true, fetchedAt: old });
    expect((await fetchStations("35")).staleAt).toBe(old);
  });
});
