// C-1213: the demo film's chapter track is an ARTIFACT, so it gets the same
// discipline as the gallery: receipts-before-prose, verified in code.
//  - the film exists and is a real WebM (EBML magic), not a placeholder;
//  - chapters.json is machine-readable, strictly time-ascending, and every
//    beat name is a literal the CAPTURE SCRIPT can actually emit (the track
//    cannot name beats the film never filmed);
//  - every restored-ledger beat NAMES its real run — "unknown" is banned at
//    the artifact level AND by the script's own honesty wall (no ?? "unknown"
//    fallback may ever return to scripts/demo.mjs);
//  - docs/DEMO-WALKTHROUGH.md is pinned to the artifact: every timestamp the
//    narration claims exists in chapters.json, and every chapter timestamp
//    appears in the narration (prose cannot drift from the film);
//  - the script mocks NOTHING: it talks only to BASE (the live hub) and never
//    imports lib/ or fakes an answer into the film.
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, statSync } from "node:fs";

const FILM = "screenshots/demo/demo-current.webm";
const CHAPTERS = "screenshots/demo/chapters.json";
const SCRIPT = "scripts/demo.mjs";
const DOC = "docs/DEMO-WALKTHROUGH.md";

const read = (p: string) => readFileSync(p, "utf8");

/**
 * Minimal EBML walk: pull the Duration float out of Segment > Info.
 * EBML ids are 1-4 bytes with the marker bit inside the id; sizes are vints.
 */
function webmDurationMs(file: string): number | null {
  const buf = readFileSync(file);
  const SEGMENT = 0x18538067;
  const INFO = 0x1549a966;
  const DURATION = 0x4489;
  const readId = (at: number): { id: number; len: number } | null => {
    const first = buf[at];
    if (first === undefined) return null;
    for (let n = 1; n <= 4; n++) {
      if (first & (0x80 >> (n - 1))) {
        if (at + n > buf.length) return null;
        return { id: buf.readUIntBE(at, n), len: n };
      }
    }
    return null;
  };
  const readSize = (at: number): { size: number; len: number } | null => {
    const first = buf[at];
    if (first === undefined) return null;
    for (let len = 1; len <= 8; len++) {
      if (first & (0x80 >> (len - 1))) {
        if (at + len > buf.length) return null;
        let size = first & ((0x80 >> (len - 1)) - 1);
        for (let k = 1; k < len; k++) size = size * 256 + buf[at + k];
        return { size, len };
      }
    }
    return null;
  };
  const walk = (from: number, to: number, depth: number): number | null => {
    let pos = from;
    while (pos < to) {
      const id = readId(pos);
      if (!id) return null;
      const size = readSize(pos + id.len);
      if (!size) return null;
      const body = pos + id.len + size.len;
      const end = Math.min(to, body + size.size);
      if (id.id === DURATION && depth === 2) {
        if (size.size === 4) return buf.readFloatBE(body);
        if (size.size === 8) return buf.readDoubleBE(body);
        return null;
      }
      if ((id.id === SEGMENT || id.id === INFO) && depth < 2) {
        const found = walk(body, end, depth + 1);
        if (found !== null) return found;
      }
      pos = end;
    }
    return null;
  };
  return walk(0, buf.length, 0);
}

describe("demo film artifact (C-1213)", () => {
  it("the film exists and is a real WebM, not a placeholder", () => {
    expect(existsSync(FILM)).toBe(true);
    const st = statSync(FILM);
    expect(st.size, "film bytes").toBeGreaterThan(200_000);
    const head = readFileSync(FILM).readUInt32BE(0);
    expect(head, "EBML magic").toBe(0x1a45dfa3); // real WebM, not a placeholder
  });

  it("chapters.json is a strictly ascending beat track of >= 6 beats", () => {
    const ch = JSON.parse(read(CHAPTERS)) as Array<{ beat: string; t: number; note: string }>;
    expect(Array.isArray(ch)).toBe(true);
    expect(ch.length).toBeGreaterThanOrEqual(6);
    let prev = -1;
    for (const c of ch) {
      expect(typeof c.beat).toBe("string");
      expect(typeof c.note).toBe("string");
      expect(Number.isFinite(c.t)).toBe(true);
      expect(c.t, `beat ${c.beat} out of order`).toBeGreaterThan(prev);
      prev = c.t;
    }
    expect(ch[0].beat).toBe("home");
    expect(ch[ch.length - 1].beat).toBe("home-close");
  });

  it("the chapter track contains no fiction: no 'unknown' receipts ever ship", () => {
    const raw = read(CHAPTERS);
    expect(raw).not.toMatch(/unknown/i);
    // the honesty wall must live in the SCRIPT too — no silent fallback
    const src = read(SCRIPT);
    expect(src).toContain("honesty wall");
    expect(src).not.toMatch(/\?\?\s*"unknown"/);
  });

  it("every filmed beat is a name the capture script can emit", () => {
    const ch = JSON.parse(read(CHAPTERS)) as Array<{ beat: string }>;
    const src = read(SCRIPT);
    for (const c of ch) {
      expect(src, `beat "${c.beat}" is not a literal in ${SCRIPT}`).toContain(`"${c.beat}"`);
    }
    // and the live beats the script promises for the recapture day exist
    for (const name of ["home", "playground-open", "playground-honest-402", "playground-answered", "cost-ledger", "home-close"]) {
      expect(src).toContain(`"${name}"`);
    }
  });

  it("restored-lane beats name the real SQLite runs they replay", () => {
    const ch = JSON.parse(read(CHAPTERS)) as Array<{ beat: string; note: string }>;
    const restored = ch.filter((c) => c.beat.endsWith("-restored") || c.beat === "cost-ledger");
    expect(restored.length).toBeGreaterThanOrEqual(3);
    for (const c of restored) {
      const m = c.note.match(/(run|snapshot) ([a-z]+-[0-9a-f-]{8,})/);
      expect(m, `${c.beat} note must carry the real id`).toBeTruthy();
      const prefix = m![2].split("-")[0];
      // C-1229: the year-end film walks EVERY store-restorable surface, so
      // the lane census gains analytics — the year's last new lane (C-1218).
      // Additive only: no prefix ever removed.
      expect(["skills", "hierarchy", "iprompter", "cost", "regression", "entities", "upload", "calibration", "analytics"]).toContain(prefix);
    }
  });

  it("the script mocks nothing: only the live hub on BASE enters the film", () => {
    const src = read(SCRIPT);
    expect(src).toContain("recordVideo");
    expect(src).not.toMatch(/from\s+"@\/lib/); // never imports the code under demo
    expect(src).not.toMatch(/vi\.mock|createMock|stub/); // no synthetic answers in the capture path
    // every route the film visits is a real page in app/ — literal gotos
    // plus the restoredBeat routes it feeds through goto(route)
    const routes = new Set<string>();
    const re = /goto\("\/([a-z-]*)"\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) routes.add(m[1]);
    const re2 = /restoredBeat\("\/([a-z-]+)"/g;
    while ((m = re2.exec(src))) routes.add(m[1]);
    expect(routes.size, "routes filmed").toBeGreaterThanOrEqual(6);
    for (const route of Array.from(routes)) {
      const file = route === "" ? "app/page.tsx" : `app/${route}/page.tsx`;
      expect(existsSync(file), `demo visits a ghost route /${route}`).toBe(true);
    }
    expect(src).toContain("BASE"); // the only wire it talks to is the live hub
  });
});

describe("narration doc is pinned to the artifact", () => {
  it("the walkthrough doc exists and cites only timestamps the film has", () => {
    expect(existsSync(DOC)).toBe(true);
    const md = read(DOC);
    const ch = JSON.parse(read(CHAPTERS)) as Array<{ t: number }>;
    const real = new Set(ch.map((c) => c.t.toFixed(1)));
    const claimed: string[] = [];
    const re = /t\+(\d+\.\d) /g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(md))) claimed.push(m[1]);
    expect(claimed.length, "narration must cite beats").toBeGreaterThanOrEqual(ch.length);
    for (const c of claimed) {
      expect(real.has(c), `narration cites t+${c} but chapters.json has no such beat`).toBe(true);
    }
  });

  it("every chapter beat is narrated — no orphan timestamps", () => {
    const md = read(DOC);
    const ch = JSON.parse(read(CHAPTERS)) as Array<{ beat: string; t: number }>;
    for (const c of ch) {
      expect(md, `beat "${c.beat}" (${c.t.toFixed(1)}s) never narrated`).toContain(c.beat);
      expect(md, `beat "${c.beat}" timestamp ${c.t.toFixed(1)} missing from narration`).toContain(
        `t+${c.t.toFixed(1)}`,
      );
    }
  });

  it("the film's runtime covers the narration (last beat inside the video)", () => {
    const ch = JSON.parse(read(CHAPTERS)) as Array<{ t: number }>;
    const last = ch[ch.length - 1].t;
    // the seal beat is recorded before ctx.close(), which flushes the final
    // frames — the film is at least as long as the track plus a tail.
    const dur = webmDurationMs(FILM);
    if (dur !== null) expect(dur / 1000).toBeGreaterThanOrEqual(last);
    else expect(last).toBeLessThan(300); // fallback floor if the EBML walk shrugs
  });
});

/* ------------------------------------------------------------------ *
 * C-1229 — year-end demo day: the walk is FULL, and FULL means PROVEN.
 * The 12-15 film walked 4 restored lanes; the year-end hub has 7
 * store-restorable surfaces (skills, hierarchy, iprompter, calibration,
 * entities, analytics, cost). Every chapter id must exist IN THE LIVE
 * STORE — receipts-before-prose taken one notch deeper than note text.
 * ------------------------------------------------------------------ */
describe("year-end full walkthrough (C-1229)", () => {
  const track = () =>
    JSON.parse(read(CHAPTERS)) as Array<{ beat: string; t: number; note: string }>;

  it("the track names EVERY store-restorable surface — the walk is full", () => {
    const beats = track().map((c) => c.beat);
    for (const required of [
      "skills-restored",
      "hierarchy-restored",
      "iprompter-restored",
      "calibration-restored",
      "entities-restored",
      "analytics-restored",
      "cost-ledger",
    ]) {
      expect(beats, `year-end film must walk ${required}`).toContain(required);
    }
    expect(beats.length, "full walk: beats beyond the 12-15 eight").toBeGreaterThanOrEqual(10);
  });

  it("every filmed receipt exists in the live SQLite store, lane-matched", async () => {
    // node:sqlite rides the project's CJS require path (lib/sqlite's law: a
    // static ESM import of the scheme gets stripped by Vite's resolver).
    const { openResultsDb, closeResultsDb } = await import("@/lib/sqlite");
    const db = openResultsDb(); // the live store: resultsDbPath() → data/results.db
    try {
      const stmt = db.prepare("SELECT lane FROM batch_runs WHERE run_id = ?");
      const restorable = track().filter(
        (c) => c.beat.endsWith("-restored") || c.beat === "cost-ledger",
      );
      expect(restorable.length).toBeGreaterThanOrEqual(7);
      for (const c of restorable) {
        const m = c.note.match(/(?:run|snapshot) ([a-z]+-[0-9a-f-]{8,})/);
        expect(m, `${c.beat} names no id`).toBeTruthy();
        const id = m![1];
        const row = stmt.get(id) as { lane: string } | undefined;
        expect(row, `chapter cites ${id} but the store has no such run`).toBeTruthy();
        expect(row!.lane, `${id} rides lane ${row!.lane}, not the beat's`).toBe(
          id.split("-")[0],
        );
      }
    } finally {
      closeResultsDb(db);
    }
  });

  it("the home beat's surface count equals the actual gallery census", () => {
    // the film claims N surfaces — the claim is checked against app/page.tsx,
    // so a new lane cannot ship while the narration still names the old count.
    const home = track().find((c) => c.beat === "home")!;
    const m = home.note.match(/(\d+) surfaces/);
    expect(m, "home beat must state a surface count").toBeTruthy();
    const src = read("app/page.tsx");
    const cards = (src.match(/^\s*href: "\/[a-z-]+",$/gm) ?? []).length;
    expect(Number(m![1])).toBe(cards);
    expect(cards, "the hub grew past the year-end census").toBeGreaterThanOrEqual(21);
  });

  it("the narration re-quotes the artifact's own ids — no stale receipts in prose", () => {
    const md = read(DOC);
    for (const c of track()) {
      const m = c.note.match(/(?:run|snapshot) ([a-z]+-[0-9a-f-]{8,})/);
      if (!m) continue;
      expect(md, `doc no longer cites ${m[1]} filmed at ${c.beat}`).toContain(m[1]);
    }
  });

  it("the capture script walks the full restored census (literals, not hopes)", () => {
    const src = read(SCRIPT);
    for (const route of [
      'await restoredBeat("/skills"',
      'await restoredBeat("/hierarchy"',
      'await restoredBeat("/iprompter"',
      'await restoredBeat("/calibration"',
      'await restoredBeat("/entities"',
      'await restoredBeat("/analytics"',
    ]) {
      expect(src, `script stopped walking ${route}`).toContain(route);
    }
  });
});
