import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { LANDING_LANES, LANDING_LAWS } from "@/lib/landing";

/* ------------------------------------------------------------------ *
 * C-1217 — the public landing page is a CONTRACT, not a poster.
 *
 * Same discipline as the README suite (C-1206): the landing page may
 * only promise what the hub actually ships. LANDING_LANES must equal
 * the real nav, href-for-href in order; every promised route must
 * exist in app/; the page must be honest-static (no client JS, no API
 * calls, no hardcoded numbers the data doesn't back); and the eight
 * laws it lists are the eight laws the README pins. A new lane edits
 * lib/landing.ts in the same commit or this suite goes red.
 * ------------------------------------------------------------------ */

const read = (p: string): string => {
  expect(existsSync(p), `${p} must exist`).toBe(true);
  return readFileSync(p, "utf8");
};

const LAYOUT = read("app/layout.tsx");
const PAGE = read("app/landing/page.tsx");
const README = read("README.md");

function navHrefs(): string[] {
  const m = LAYOUT.match(/\{\s*href:\s*"\/[a-z0-9-]+",\s*label:/g) ?? [];
  return m.map((s) => s.match(/"\/([a-z0-9-]+)"/)![1]);
}

describe("LANDING_LANES ↔ the real nav — one list, no drift", () => {
  it("the landing promises EXACTLY the nav lanes, in nav order", () => {
    expect(LANDING_LANES.map((l) => l.href)).toEqual(navHrefs());
  });

  it("every promised lane is a real route on disk", () => {
    for (const l of LANDING_LANES) {
      expect(
        existsSync(`app/${l.href}/page.tsx`),
        `landing advertises /${l.href} but app/${l.href}/page.tsx does not exist`,
      ).toBe(true);
    }
  });

  it("hrefs are unique and clean (no slashes, no spaces)", () => {
    const hrefs = LANDING_LANES.map((l) => l.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const h of hrefs) expect(h).toMatch(/^[a-z0-9-]+$/);
  });

  it("every lane carries a real title and a one-sentence blurb with substance", () => {
    for (const l of LANDING_LANES) {
      expect(l.title.trim().length, `${l.href} title`).toBeGreaterThan(2);
      expect(l.blurb.trim().length, `${l.href} blurb too thin`).toBeGreaterThanOrEqual(40);
      expect(l.blurb, `${l.href} blurb must be one sentence`).not.toMatch(/\.\s+\S/);
      expect(l.blurb.toLowerCase(), `${l.href} blurb must not placeholder`).not.toMatch(
        /lorem|todo|tbd|coming soon/,
      );
    }
  });
});

describe("the landing copy rides the data, not memory", () => {
  it("the page is HONEST-STATIC: server-only, zero client JS, zero fetches", () => {
    expect(PAGE).not.toContain('"use client"');
    expect(PAGE).not.toMatch(/\bfetch\(/);
    expect(PAGE).not.toMatch(/\buseState\b|\buseEffect\b/);
    expect(PAGE).toContain('from "@/lib/landing"');
  });

  it("the page defines NO lane data of its own (no forked lists)", () => {
    // no hardcoded lane href objects — every card must come from the map
    expect(PAGE).not.toMatch(/\{\s*href:\s*"[^"]+",\s*(title|label):/);
    expect(PAGE).toContain("LANDING_LANES.map");
    expect(PAGE).toContain("LANDING_LAWS.map");
  });

  it("no digit claims the arrays don't back (counts come from .length)", () => {
    // "20 lanes" / "21 surfaces" style literals are banned in the page source
    expect(PAGE).not.toMatch(/\b\d+\s+(lanes|levels|surfaces)\b/);
    expect(PAGE).toMatch(/LANDING_LANES\.length/);
  });

  it("the eight laws match the README's law list, in order", () => {
    const readmeLaws = [...README.matchAll(/\n- \*\*([^.*]+)\.\*\*/g)].map((m) =>
      m[1].trim().toLowerCase(),
    );
    expect(readmeLaws.length, "README must list its laws in the pinned bullet shape").toBe(8);
    expect(LANDING_LAWS.length).toBe(readmeLaws.length);
    LANDING_LAWS.forEach((law, i) => {
      expect(
        readmeLaws[i].includes(law.name.toLowerCase()),
        `law ${i + 1}: landing says '${law.name}', README says '${readmeLaws[i]}'`,
      ).toBe(true);
      expect(law.line.length, `${law.name} line too thin`).toBeGreaterThanOrEqual(60);
    });
  });
});

describe("the landing route is wired and framed", () => {
  it("the layout footer links the front door", () => {
    expect(LAYOUT).toContain('href="/landing"');
  });

  it("the landing is NOT smuggled into the nav or the gallery (it is a door, not a lane)", () => {
    expect(navHrefs()).not.toContain("landing");
    const home = read("app/page.tsx");
    expect(home).not.toContain("/landing");
  });

  it("README cites the landing page AND its contract files", () => {
    expect(README).toContain("/landing");
    expect(README).toContain("lib/landing.ts");
    expect(README).toContain("lib/__tests__/landing.test.ts");
  });

  it("a11y parity with the home gallery: real labeled list, one clean link per card", () => {
    expect(PAGE).toContain('<ul className="home-cards"');
    expect(PAGE).toContain('aria-labelledby="landing-lanes-heading"');
    expect(PAGE).toContain("<li key={lane.href}>");
    expect(PAGE).toContain("aria-label={`Lane ${i + 1}: ${lane.title} — open`}");
  });

  it("the honesty block ships with the door (synthetic corpora + loud refusal)", () => {
    expect(PAGE).toContain("Honesty, up front");
    expect(PAGE).toContain("provenance never lies");
    expect(PAGE).toContain("docs/COMMIT-TRAIN-C.md");
  });
});
