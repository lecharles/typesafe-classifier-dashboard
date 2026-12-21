import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/* ------------------------------------------------------------------ *
 * C-1206 — README + docs overhaul, fresh screenshot gallery.
 *
 * Docs rows on this lane ship WITH teeth (precedent: train-close, the
 * case-study suites): the README is treated as a CONTRACT, not prose.
 * Every route, count, path, and gallery image it claims must resolve
 * against the real tree, the nav, the gallery cards, and the screenshot
 * script — or the suite fails like a broken ladder would.
 * ------------------------------------------------------------------ */

const read = (p: string): string => {
  expect(existsSync(p), `${p} must exist`).toBe(true);
  return readFileSync(p, "utf8");
};

const README = () => read("README.md");
const LAYOUT = () => read("app/layout.tsx");
const PAGE = () => read("app/page.tsx");
const SCRIPT = () => read("scripts/screenshots.mjs");

/* The nav is the single source of truth for "what the hub is". */
function navHrefs(): string[] {
  const m = LAYOUT().match(/\{\s*href:\s*"\/[a-z0-9-]+",\s*label:/g) ?? [];
  return m.map((s) => s.match(/"\/([a-z0-9-]+)"/)![1]);
}

/* Gallery cards on the home page, in order. */
function cardHrefs(): string[] {
  const m = PAGE().match(/href:\s*"\/[a-z0-9-]+",\s*num:\s*"Level \d+"/g) ?? [];
  return m.map((s) => s.match(/"\/([a-z0-9-]+)"/)![1]);
}

function levelCount(): number {
  return (PAGE().match(/num:\s*"Level \d+"/g) ?? []).length;
}

function apiRouteGroups(): string[] {
  return readdirSync("app/api", { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
}

function pngSize(p: string): { bytes: number; w: number; h: number } {
  const buf = readFileSync(p);
  const magic = buf.subarray(0, 8);
  expect(
    [...magic],
    `${p} must be a real PNG (magic bytes)`,
  ).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  // IHDR: width @16..19, height @20..23 (big-endian)
  return { bytes: buf.length, w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

describe("README ↔ nav — the 21 surfaces are ONE list", () => {
  const NAV = navHrefs();

  it("the nav owns 21 lanes and the home cards match it exactly", () => {
    expect(NAV.length, "nav hrefs parsed").toBe(21);
    expect(cardHrefs()).toEqual(NAV); // same hrefs, same order
    expect(levelCount()).toBe(21);
  });

  it("README states the real surface count", () => {
    expect(README()).toContain(`${NAV.length} surfaces`);
  });

  it("the lane table lists every nav route, once each, with its level", () => {
    const md = README();
    const rows = [...md.matchAll(/^\| (\d+) \| `(\/[a-z0-9-]+)` \|/gm)];
    expect(rows.length, "README lane-table rows").toBe(21);
    const seen = rows.map((r) => r[2].slice(1));
    expect(new Set(seen).size, "no lane listed twice").toBe(seen.length);
    for (const href of NAV) {
      expect(seen, `nav route /${href} missing from the README table`).toContain(href);
    }
    // the level numbers ride the table in the same order the cards do
    expect(rows.map((r) => Number(r[1]))).toEqual(cardHrefs().map((_, i) => i + 1));
  });

  it("every nav route appears somewhere in the README (links included)", () => {
    const md = README();
    for (const href of NAV) expect(md, `/${href} never mentioned`).toContain(`/${href}`);
  });
});

describe("README ↔ tree — counts and paths resolve", () => {
  it("the API-route-group count is real, not remembered", () => {
    const n = apiRouteGroups().length;
    expect(README(), "README must state the true app/api group count").toContain(
      `${n} route groups`,
    );
    expect(n).toBe(37); // 12-18 row: /api/analytics joins the family (anonymous lane-click beacon)
  });

  it("every backticked repo path in the README exists on disk", () => {
    const md = README();
    const tokens = [...md.matchAll(/`((?:docs|lib|app|data|scripts|components|public)\/[^`\s]*)`/g)]
      .map((m) => m[1]);
    expect(tokens.length, "README should cite repo paths at all").toBeGreaterThanOrEqual(10);
    for (const tok of tokens) {
      if (tok.includes("<")) continue; // template placeholders like lib/<lane>.ts are not paths
      const p = tok.endsWith("/") ? tok.slice(0, -1) : tok;
      expect(existsSync(p), `README cites a path that does not exist: ${tok}`).toBe(true);
    }
  });

  it("the README version marker matches package.json", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(README()).toContain(`v${pkg.version}`);
  });

  it("the stale three-dashboard README is gone (the overhaul landed)", () => {
    const md = README();
    expect(md).not.toContain("three dashboards");
    expect(md).not.toMatch(/21 unit tests/);
  });
});

describe("test-count claim — a floor, never fiction", () => {
  it("the N+ in the README never exceeds the raw it()/test() census", () => {
    const m = README().match(/(\d+)\+ tests/);
    expect(m, "README must carry an N+ tests claim").toBeTruthy();
    const claimed = Number(m![1]);
    let raw = 0;
    for (const dir of ["lib/__tests__", "components/__tests__"]) {
      for (const f of readdirSync(dir)) {
        if (!/\.(test)\.(ts|tsx)$/.test(f)) continue;
        const src = readFileSync(join(dir, f), "utf8");
        raw += (src.match(/^\s*(?:it|test)\s*\(/gm) ?? []).length;
      }
    }
    expect(raw, "raw test census must back the README's floor").toBeGreaterThanOrEqual(claimed);
  });
});

describe("the screenshot gallery — fresh, real, and complete", () => {
  function refs(): string[] {
    return [...README().matchAll(/!\[[^\]]*\]\((screenshots\/[^)\s]+)\)/g)].map((m) => m[1]);
  }

  it("the README gallery references one shot per surface (home + 21 lanes)", () => {
    const r = refs();
    expect(r.length, "gallery image refs").toBe(navHrefs().length + 1);
    expect(new Set(r).size, "no image referenced twice").toBe(r.length);
  });

  it("every referenced shot exists, is a real PNG, and is a real page capture", () => {
    for (const ref of refs()) {
      expect(existsSync(ref), `${ref} missing on disk`).toBe(true);
      const { bytes, w, h } = pngSize(ref);
      expect(bytes, `${ref} is not a throwaway file`).toBeGreaterThan(30_000);
      expect(w, `${ref} width (deviceScaleFactor 2 of 1440)`).toBeGreaterThanOrEqual(2880);
      expect(h, `${ref} height (fullPage, ≥ viewport)`).toBeGreaterThanOrEqual(900);
    }
  });

  it("the gallery is FRESH: no shot predates the December close", () => {
    const closeMs = Date.parse("2026-12-01T00:00:00-08:00");
    for (const f of readdirSync("screenshots").filter((x) => x.endsWith(".png"))) {
      expect(statSync(join("screenshots", f)).mtimeMs, `${f} predates December — stale gallery`).toBeGreaterThan(closeMs);
    }
  });

  it("no orphan shots: every PNG on disk is referenced by the README", () => {
    const md = README();
    for (const f of readdirSync("screenshots").filter((x) => x.endsWith(".png"))) {
      expect(md, `screenshots/${f} exists but no README references it`).toContain(
        `screenshots/${f}`,
      );
    }
  });

  it("the capture script visits every surface the gallery claims", () => {
    const s = SCRIPT();
    expect(s).toContain(`goto("/")`);
    for (const href of navHrefs()) {
      expect(s, `script never visits /${href}`).toContain(`"/${href}"`);
    }
    // and it earns the shots honestly — the shared batch discipline + live waits
    expect(s).toContain("Run batch 5");
    expect(s).toContain("Running 5…");
    expect(s).not.toMatch(/localhost:3001/); // the hub answers on 8094, not the old dev port
  });
});
