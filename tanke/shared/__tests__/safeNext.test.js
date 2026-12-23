import { describe, expect, it } from "vitest";
import { safeNext } from "../safeNext.js";

describe("safeNext", () => {
  it("deja pasar rutas propias con sus parámetros", () => {
    for (const path of ["/", "/admin", "/cuenta?tab=ajustes", "/guias#precio"]) {
      expect(safeNext(path)).toBe(path);
    }
  });

  it("cualquier otra cosa acaba en la cuenta", () => {
    for (const value of [
      undefined,
      null,
      "",
      ["/admin"],
      "admin",
      "https://otra.com",
      "//otra.com",
      "/\\otra.com",
      "/\t/otra.com",
      "/\n/otra.com",
      "/.//otra.com",
      "/x/..//otra.com",
      "javascript:alert(1)",
    ]) {
      expect(safeNext(value)).toBe("/cuenta");
    }
  });
});
