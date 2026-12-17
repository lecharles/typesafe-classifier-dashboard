// @vitest-environment node
/**
 * C-1214 coverage push — the SSR half of the export primitive: on the server
 * there is no window, so downloadFile must be a SILENT NO-OP (never a crash —
 * a server-rendered export button that throws takes the whole page down).
 * Node env here is the point: `typeof window === "undefined"` is the REAL
 * condition, not a mock of it. Pure CSV/JSON still work server-side.
 */
import { describe, it, expect, vi } from "vitest";
import { downloadFile, toCSV, toJSON } from "@/lib/export";

describe("export under SSR (node env, no window)", () => {
  it("typeof window is genuinely undefined here — the environment is the premise", () => {
    expect(typeof window).toBe("undefined");
  });

  it("downloadFile no-ops instead of throwing", () => {
    expect(() => downloadFile("x.csv", "a,b", "text/csv")).not.toThrow();
  });

  it("toCSV/toJSON stay pure and usable for API routes", () => {
    expect(toCSV([{ a: 1 }])).toBe("a\r\n1");
    expect(JSON.parse(toJSON([{ a: 1 }]))).toEqual([{ a: 1 }]);
  });
});
