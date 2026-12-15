import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkGovAlert, resetOpsAlert } from "../opsAlert.js";

const HOUR = 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 15, 12, 0);

function health(overrides = {}) {
  return {
    lastOkAt: now - 5 * HOUR,
    lastErrorAt: now - 60 * 1000,
    lastError: "Gov API responded with 503",
    failingSince: null,
    minutesSinceOk: 300,
    ...overrides,
  };
}

describe("aviso por correo cuando cae el Ministerio", () => {
  beforeEach(() => {
    resetOpsAlert();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("sin destinatario no envía nada", async () => {
    const send = vi.fn();
    const result = await checkGovAlert({
      now,
      health: health({ failingSince: now - 5 * HOUR }),
      send,
      to: "",
    });
    expect(result).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("no avisa por un fallo de menos de tres horas", async () => {
    const send = vi.fn();
    const result = await checkGovAlert({
      now,
      health: health({ failingSince: now - 2 * HOUR }),
      send,
      to: "ops@example.com",
    });
    expect(result).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("avisa una sola vez por caída y otra cuando vuelve", async () => {
    const send = vi.fn(async () => ({ delivered: true }));
    const to = "ops@example.com";

    const down = health({ failingSince: now - 4 * HOUR });
    expect(await checkGovAlert({ now, health: down, send, to })).toBe("caida");
    expect(await checkGovAlert({ now: now + HOUR, health: down, send, to })).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      to,
      subject: "Tanke: el Ministerio no responde",
    });
    expect(send.mock.calls[0][0].text).toContain("Gov API responded with 503");
    expect(send.mock.calls[0][0].text).toContain("GOV_API_BASE");

    const back = health({ failingSince: null, lastOkAt: now + 2 * HOUR });
    expect(await checkGovAlert({ now: now + 2 * HOUR, health: back, send, to })).toBe(
      "recuperado",
    );
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].subject).toBe("Tanke: el Ministerio vuelve a responder");
  });

  it("si el envío falla lo reintenta en la siguiente vuelta", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error("SMTP caído"))
      .mockResolvedValueOnce({ delivered: true });
    const to = "ops@example.com";
    const down = health({ failingSince: now - 4 * HOUR });

    await expect(checkGovAlert({ now, health: down, send, to })).rejects.toThrow("SMTP caído");
    expect(await checkGovAlert({ now: now + HOUR, health: down, send, to })).toBe("caida");
    expect(send).toHaveBeenCalledTimes(2);
  });
});
