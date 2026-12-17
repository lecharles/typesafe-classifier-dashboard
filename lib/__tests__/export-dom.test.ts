/**
 * C-1214 coverage push — the D8 DOWNLOAD path (lib/export.ts:27-38), the one
 * export primitive every lane shares, previously only tested through its pure
 * half. Pins: blob carries the exact text + mime, the anchor downloads under
 * the requested name, and the element/object URL are CLEANED UP (no anchor
 * leaks into body, revoke always runs).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { downloadFile, toCSV } from "@/lib/export";

describe("export.downloadFile (jsdom)", () => {
  const urlProto = URL as unknown as Record<string, unknown>;
  afterEach(() => {
    delete urlProto.createObjectURL;
    delete urlProto.revokeObjectURL;
  });

  it("blobs the text, downloads under `name`, cleans up after itself", () => {
    const created: Blob[] = [];
    const revoke = vi.fn();
    urlProto.createObjectURL = vi.fn((b: Blob) => {
      created.push(b);
      return "blob:fake-1";
    });
    urlProto.revokeObjectURL = revoke;

    downloadFile("runs.csv", "a,b\r\n1,2", "text/csv");

    expect(created).toHaveLength(1);
    expect(created[0].type).toBe("text/csv");
    expect(revoke).toHaveBeenCalledWith("blob:fake-1");
    expect(document.querySelector("a")).toBeNull(); // appended, clicked, REMOVED
  });

  it("the anchor gets href + download name and actually clicks", async () => {
    urlProto.createObjectURL = vi.fn(() => "blob:fake-2");
    urlProto.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    let hrefSeen = "";
    let nameSeen = "";
    const append = vi.spyOn(document.body, "appendChild");
    downloadFile("leaderboard.json", "[]", "application/json");
    const a = append.mock.calls[0][0] as HTMLAnchorElement;
    hrefSeen = a.getAttribute("href") ?? "";
    nameSeen = a.getAttribute("download") ?? "";
    expect(hrefSeen).toBe("blob:fake-2");
    expect(nameSeen).toBe("leaderboard.json");
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
    append.mockRestore();
  });

  it("empty text still ships a valid (empty) file — a zero-row export is honest, not a no-op", () => {
    urlProto.createObjectURL = vi.fn(() => "blob:fake-3");
    urlProto.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    downloadFile("empty.csv", toCSV([]), "text/csv");
    expect(urlProto.createObjectURL).toHaveBeenCalled();
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });
});
