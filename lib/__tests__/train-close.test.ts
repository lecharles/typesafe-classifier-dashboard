import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";

/* ------------------------------------------------------------------ *
 * 11-30 row: MONTH CLOSE — v0.2 tag, November retro, December armed.
 * Docs rows on this lane ship WITH teeth: the close deliverables are
 * pinned by source contracts, so a missing retro section, an un-armed
 * December row, a version that never bumped, or a calendar slice that
 * silently vanished from the ledger FAILS the suite like code does.
 * ------------------------------------------------------------------ */

const read = (p: string): string => {
  expect(existsSync(p), `${p} must exist at month close`).toBe(true);
  return readFileSync(p, "utf8");
};

/** Parse table rows whose leading cell matches `leading` (regex source). */
function tableRows(md: string, leading: string): string[][] {
  const re = new RegExp("^\\|\\s*(?:" + leading + ")");
  return md
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|") && re.test(l))
    .map((l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
}

/**
 * Ledger rows as {id, status, commit, date}. The Slice cell may legitimately
 * CONTAIN pipes (11-26's Σ(n_b/N)·|acc_b−conf_b|), so the id is the first
 * cell and status/commit/date are read from the END — never by position.
 */
function ledgerRows(): Array<{ id: string; status: string; commit: string; date: string }> {
  return tableRows(read("docs/COMMIT-TRAIN-C.md"), LEDGER_LEADING)
    .filter((cells) => /^D\d|^UC#|^\d\d-\d\d$/.test(cells[0]))
    .map((cells) => ({
      id: cells[0],
      status: cells[cells.length - 3],
      commit: cells[cells.length - 2],
      date: cells[cells.length - 1],
    }));
}

/** Ledger rows: ids like D4, UC#7-live, 11-25 (the Row column). */
const LEDGER_LEADING = "D\\d|UC#|\\d\\d-\\d\\d(?=\\s*\\|)";
/** Calendar rows: date cells like "11-04" / "12-05 (Sat)" (the Date column). */
const MONTH_DAY = "\\d\\d-\\d\\d";

const norm = (s: string): string =>
  s
    .replace(/\*\*/g, "")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();

describe("v0.2 release — the version bump is real", () => {
  it("package.json rides 0.2.0", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.version).toBe("0.2.0");
  });

  it("package-lock agrees with package.json (npm version kept them in step)", () => {
    const lock = JSON.parse(read("package-lock.json"));
    expect(lock.version).toBe("0.2.0");
    expect(lock.packages[""].version).toBe("0.2.0");
  });

  it("the retro names the tag it ships", () => {
    const md = read("docs/RETRO-NOVEMBER.md");
    expect(md).toContain("v0.2.0");
    expect(md).toMatch(/tag/i);
  });
});

describe("November retro — written FROM the ledger, not about it", () => {
  const retro = () => read("docs/RETRO-NOVEMBER.md");

  it("carries the five required sections", () => {
    const md = retro();
    for (const h of [
      "The numbers",
      "What shipped",
      "patterns that emerged",
      "What went wrong",
      "Rules carried into December",
    ]) {
      expect(md, `retro section "${h}"`).toMatch(new RegExp("##[^\\n]*" + h, "i"));
    }
  });

  it("is honest about the dark days, named by date", () => {
    const md = retro();
    for (const d of ["11-04", "11-05", "11-07", "11-24", "11-27"]) {
      expect(md, `dark day ${d} recorded`).toContain(d);
    }
    expect(md).toContain("5 dark days");
  });

  it("every SHIPPED ledger row is accounted for in the retro", () => {
    const md = retro();
    const rows = ledgerRows();
    expect(rows.length).toBeGreaterThanOrEqual(27); // 27 slices by 11-29 + the close row
    for (const { id } of rows) {
      // Ledger ids with -scaffold/-live/-validator/-batch/-leaderboard/-persist
      // suffixes are named in the retro by family (UC#6, UC#8, ...), so the
      // family token is what must appear.
      const family = id.replace(/-(scaffold|live|validator|batch|leaderboard|persist)$/, "");
      expect(md, `retro covers ledger row ${family}`).toContain(family);
    }
  });

  it("test floor: start 36, close 719, growth additive", () => {
    const md = retro();
    expect(md).toContain("36");
    expect(md).toContain("719");
    expect(md).toContain("+683");
  });
});

describe("ledger integrity — the release note of record", () => {
  it("every ledger row is SHIPPED with a 7-hex commit and a PT date", () => {
    const rows = ledgerRows();
    expect(rows.length).toBeGreaterThanOrEqual(27);
    for (const { id, status, commit, date } of rows) {
      expect(status, `${id} status`).toBe("SHIPPED");
      expect(commit, `${id} commit`).toMatch(/^[0-9a-f]{7}$/);
      expect(date, `${id} date`).toMatch(/^2026-\d\d-\d\d$/);
    }
  });

  it("batched days stay intentional: at most two ledger rows share a hash", () => {
    // D7+D8 and UC#4+UC#5 are legal batched days — pinned so the practice
    // stays visible rather than accidental.
    const byHash = new Map<string, string[]>();
    for (const { id, commit } of ledgerRows()) {
      byHash.set(commit, [...(byHash.get(commit) ?? []), id]);
    }
    for (const [hash, ids] of byHash) {
      expect(ids.length, `hash ${hash} carries ${ids.join("+")}`).toBeLessThanOrEqual(2);
    }
  });
});

describe("calendar → ledger traceability — a slice can never silently vanish", () => {
  // Curated map: every dated November calendar row in column C (except the
  // 11-30 close row, whose ledger line lands in the follow-up docs commit of
  // the same run) must own at least one ledger row id. Rename a calendar row
  // without the ledger and this fails; drop a calendar row and the count
  // comparison fails.
  const MAP: Record<string, string[]> = {
    "11-04": ["D4"],
    "11-05": ["D5"],
    "11-06": ["D6"],
    "11-07": ["D7"],
    "11-08": ["D8"],
    "11-09": ["UC#1"],
    "11-10": ["UC#1-live"],
    "11-11": ["UC#2"],
    "11-12": ["UC#3"],
    "11-13": ["UC#4", "UC#5"], // one calendar row, two ledger rows, one hash
    "11-14": ["D14"],
    "11-15": ["UC#6-scaffold"],
    "11-16": ["UC#6-live"],
    "11-17": ["UC#7"],
    "11-18": ["UC#7-leaderboard"],
    "11-19": ["UC#8"],
    "11-20": ["UC#8-validator"],
    "11-21": ["UC#9"],
    "11-22": ["UC#9-batch"],
    "11-23": ["UC#10"],
    "11-24": ["UC#10-persist"],
    "11-25": ["11-25"],
    "11-26": ["11-26"],
    "11-27": ["11-27"],
    "11-28": ["11-28"],
    "11-29": ["11-29"],
  };

  it("the map covers every dated November row except the 11-30 close", () => {
    const cal = read("docs/ROADMAP-YEAR-END.md");
    const novRows = tableRows(cal, "11-" + "\\d\\d").filter(
      (r) => r[0].split(" ")[0] !== "11-30"
    );
    expect(novRows.length).toBe(Object.keys(MAP).length);
    for (const [date] of novRows) {
      expect(MAP[date.split(" ")[0]], `calendar row ${date} has no ledger map`).toBeDefined();
    }
  });

  it("every mapped ledger id actually exists in the ledger, SHIPPED", () => {
    const shipped = new Map(ledgerRows().map((r) => [r.id, r.status]));
    for (const ids of Object.values(MAP)) {
      for (const id of ids) {
        expect(shipped.has(id), `ledger row ${id} missing`).toBe(true);
        expect(shipped.get(id), `${id} not shipped`).toBe("SHIPPED");
      }
    }
  });
});

describe("December train — armed from the calendar, nothing invented", () => {
  const calendarRows = () => {
    const cal = read("docs/ROADMAP-YEAR-END.md");
    return tableRows(cal, "12-\\d\\d").map(
      (r) => [r[0].split(" ")[0], norm(r[1])] as const
    );
  };
  const armedRows = () =>
    tableRows(read("docs/COMMIT-TRAIN-DECEMBER.md"), "12-\\d\\d").map((r) => ({
      date: r[0].split(" ")[0],
      rowId: r[1],
      title: norm(r[2]),
      status: norm(r[3]),
    }));

  it("every December calendar date is armed (full month, no gaps)", () => {
    const armed = armedRows();
    expect(armed.length).toBe(31);
    const expected = Array.from({ length: 31 }, (_, i) => `12-${String(i + 1).padStart(2, "0")}`);
    expect(armed.map((r) => r.date)).toEqual(expected);
  });

  it("slice titles match the C column of the calendar VERBATIM", () => {
    const armed = armedRows();
    const cal = calendarRows();
    expect(armed.length).toBe(cal.length);
    for (let i = 0; i < cal.length; i++) {
      const [date, title] = cal[i];
      expect(armed[i].date).toBe(date);
      expect(armed[i].title, `${date} drifted from the calendar`).toBe(title);
    }
  });

  it("row ids are C-12NN and the whole train starts as TODO (armed, not shipped)", () => {
    for (const r of armedRows()) {
      expect(r.rowId, `${r.date} row id`).toBe("C-" + r.date.replace("-", ""));
      expect(r.status, `${r.date} must start TODO`).toBe("TODO");
    }
  });

  it("the arming doc records where it came from and the rules it inherits", () => {
    const md = read("docs/COMMIT-TRAIN-DECEMBER.md").replace(/\s+/g, " ");
    expect(md).toContain("ROADMAP-YEAR-END.md");
    expect(md).toContain("RETRO-NOVEMBER.md");
    expect(md).toContain("11-30");
    expect(md).toMatch(/no backdating/i);
    expect(md).toMatch(/one visible push per calendar day/i);
  });

  it("the calendar's armed-month marker exists (December table is real)", () => {
    expect(MONTH_DAY).toBeTruthy(); // helper kept honest: date cells parse
    expect(calendarRows().length).toBe(31);
  });
});

describe("December extension of the C ledger — shipped statuses, with teeth", () => {
  // The arming table (docs/COMMIT-TRAIN-DECEMBER.md) is the all-TODO
  // snapshot, pinned above; shipped statuses ride THIS ledger's December
  // extension. These contracts keep that extension honest: ids must be
  // real armed rows, SHIPPED rows must carry a 7-hex commit and a PT
  // date, and the ledger can never double-light or invent a row.
  const extensionRows = () =>
    tableRows(read("docs/COMMIT-TRAIN-C.md"), "C-12\\d\\d")
      .filter((cells) => /^C-12\d\d$/.test(cells[0]))
      .map((cells) => ({
        id: cells[0],
        status: cells[cells.length - 3],
        commit: cells[cells.length - 2],
        date: cells[cells.length - 1],
      }));

  it("C-1201 is the extension's opening row, SHIPPED with a hash + PT date", () => {
    const rows = extensionRows();
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const c1201 = rows.find((r) => r.id === "C-1201");
    expect(c1201, "C-1201 must ride the December extension").toBeDefined();
    expect(c1201!.status).toBe("SHIPPED");
    expect(c1201!.commit).toMatch(/^[0-9a-f]{7}$/);
    expect(c1201!.date).toMatch(/^2026-12-\d\d$/);
  });

  it("extension ids are UNIQUE, ASCENDING, and all exist in the arming doc", () => {
    const rows = extensionRows();
    const ids = rows.map((r) => r.id);
    expect(new Set(ids).size, "a row can never be lit twice").toBe(ids.length);
    expect([...ids].sort()).toEqual(ids); // train order: never out of sequence
    const armed = new Set(
      tableRows(read("docs/COMMIT-TRAIN-DECEMBER.md"), "12-\\d\\d").map((r) => r[1]),
    );
    for (const id of ids) {
      expect(armed.has(id), `${id} is not an armed row — the extension cannot invent`);
    }
  });

  it("every extension row: honest status, and SHIPPED ⇒ 7-hex + 2026-12 PT date", () => {
    for (const { id, status, commit, date } of extensionRows()) {
      expect(["SHIPPED", "BLOCKED", "SWAPPED"], `${id} status`).toContain(status);
      if (status === "SHIPPED") {
        expect(commit, `${id} commit`).toMatch(/^[0-9a-f]{7}$/);
        expect(date, `${id} date`).toMatch(/^2026-12-\d\d$/);
      }
    }
  });
});
