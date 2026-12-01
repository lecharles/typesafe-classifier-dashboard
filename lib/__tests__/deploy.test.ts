import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resultsDbPath, openResultsDb, closeResultsDb, saveBatchRun, loadLatestRun } from "../sqlite";

/* ------------------------------------------------------------------ *
 * C-1201 — one-click deploy prep (Vercel).
 *
 * Docs rows on this lane ship WITH teeth (precedent: train-close.test.ts):
 * the deploy surface is pinned so the one-click button, the env contract,
 * and the serverless store flip cannot silently rot.
 * ------------------------------------------------------------------ */

const read = (p: string): string => {
  expect(existsSync(p), `${p} must exist`).toBe(true);
  return readFileSync(p, "utf8");
};

/* ------------------------------------------------------------------ *
 * The env contract: every process.env var the app READS is documented
 * in .env.example and in the deploy runbook. Add a new env read without
 * documenting it and the suite fails — a deploy that cannot be
 * configured from the docs is not one-click.
 *
 * Platform-injected vars (VERCEL, NODE_ENV) are exempt from the BUTTON's
 * env= list — the user never sets them — but the runbook must still
 * explain them: an undocumented env read is a hidden config either way.
 * ------------------------------------------------------------------ */

const PLATFORM_INJECTED = new Set(["VERCEL", "VERCEL_ENV", "VERCEL_URL", "NODE_ENV"]);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "__tests__" || name === "node_modules" || name === ".next") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

function envReads(): string[] {
  const names = new Set<string>();
  for (const f of [...sourceFiles("lib"), ...sourceFiles("app")]) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) {
      names.add(m[1]);
    }
  }
  return [...names].sort();
}

describe("env contract — the deploy is configurable from the docs alone", () => {
  const reads = envReads();

  it("the app reads a non-empty env surface (the scan actually found something)", () => {
    expect(reads.length).toBeGreaterThanOrEqual(7);
    expect(reads).toContain("AI_GATEWAY_API_KEY");
    expect(reads).toContain("TYPESAFE_API_BASE");
    expect(reads).toContain("RESULTS_DB_PATH");
  });

  it("every USER-CONFIGURABLE env read is documented in .env.example (platform vars exempt)", () => {
    const example = read(".env.example");
    for (const name of reads) {
      if (PLATFORM_INJECTED.has(name)) continue; // VERCEL is injected by the host, not set in .env
      expect(example, `.env.example must document ${name}`).toContain(name);
    }
  });

  it("every env read appears in DEPLOY-VERCEL.md (user vars in the table, platform vars explained)", () => {
    const doc = read("docs/DEPLOY-VERCEL.md");
    for (const name of reads) {
      expect(doc, `docs/DEPLOY-VERCEL.md must mention ${name}`).toContain(`\`${name}\``);
      if (!PLATFORM_INJECTED.has(name)) {
        expect(doc, `${name} must ride the var TABLE row`).toMatch(new RegExp(`^\\|\\s*\`${name}\``, "m"));
      }
    }
  });
});

/* ------------------------------------------------------------------ *
 * vercel.json — real config, valid JSON, no secrets in it.
 * ------------------------------------------------------------------ */

describe("vercel.json — the one-click project config", () => {
  const cfg = () => JSON.parse(read("vercel.json"));

  it("parses and pins the Next.js framework + commands", () => {
    const j = cfg();
    expect(j.framework).toBe("nextjs");
    expect(j.buildCommand).toBe("npm run build");
    expect(j.installCommand).toBe("npm install");
  });

  it("carries NO secret-shaped strings (keys live in project env, never in git)", () => {
    const raw = read("vercel.json");
    expect(raw).not.toMatch(/vck_|sk-[A-Za-z0-9]|ghp_|xox[bp]-/);
  });

  it("package.json pins the Node 22 runtime the node:sqlite store needs", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.engines?.node).toBe("22.x");
  });
});

/* ------------------------------------------------------------------ *
 * The button — one-click deploy link, pinned to THIS repo and to
 * every env var the app reads (the same contract as above, on the
 * user-facing side: the clone dialog must ask for everything).
 * ------------------------------------------------------------------ */

describe("one-click button — README carries the real link", () => {
  const md = () => read("README.md");
  const url = () => {
    const m = md().match(/https:\/\/vercel\.com\/new\/clone\?[^\s)"']+/);
    expect(m, "README must carry a vercel.com/new/clone one-click URL").toBeTruthy();
    return m![0];
  };

  it("points at lecharles/typesafe-classifier-dashboard", () => {
    const u = url();
    expect(u).toContain(
      "repository-url=https%3A%2F%2Fgithub.com%2Flecharles%2Ftypesafe-classifier-dashboard",
    );
  });

  it("asks the clone dialog for every env var the user must set (platform vars exempt)", () => {
    const u = url();
    const envParam = u.match(/[?&]env=([^&]+)/)?.[1] ?? "";
    const listed = decodeURIComponent(envParam).split(",");
    for (const name of envReads()) {
      if (PLATFORM_INJECTED.has(name)) continue; // the user never sets VERCEL=1 — Vercel does
      expect(listed, `button env= must list ${name}`).toContain(name);
    }
  });

  it("links the runbook docs/DEPLOY-VERCEL.md from the README", () => {
    expect(md()).toContain("docs/DEPLOY-VERCEL.md");
    expect(read("docs/DEPLOY-VERCEL.md")).toMatch(/persistence|\/tmp/i);
  });

  it("gitignores .vercel CLI state (local deploy metadata never in git)", () => {
    expect(read(".gitignore")).toContain(".vercel/");
  });
});

/* ------------------------------------------------------------------ *
 * The store flip, IN CODE: serverless filesystems are read-only except
 * /tmp, so when the runtime announces itself (VERCEL=1) the store's
 * default home flips — and RESULTS_DB_PATH still outranks everything.
 * ------------------------------------------------------------------ */

describe("resultsDbPath — the serverless store flip", () => {
  const snapshot = () => ({
    db: process.env.RESULTS_DB_PATH,
    vercel: process.env.VERCEL,
  });
  const restore = (s: ReturnType<typeof snapshot>) => {
    for (const [k, v] of Object.entries({ RESULTS_DB_PATH: s.db, VERCEL: s.vercel })) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };

  it("unset + no VERCEL marker = the durable VPS default data/results.db", () => {
    const s = snapshot();
    try {
      delete process.env.RESULTS_DB_PATH;
      delete process.env.VERCEL;
      expect(resultsDbPath()).toBe(join(process.cwd(), "data", "results.db"));
    } finally {
      restore(s);
    }
  });

  it("VERCEL=1 flips the default into the ONLY writable place (/tmp)", () => {
    const s = snapshot();
    try {
      delete process.env.RESULTS_DB_PATH;
      process.env.VERCEL = "1";
      const p = resultsDbPath();
      expect(p).toBe(join(tmpdir(), "jev-results.db"));
      expect(p.startsWith(tmpdir())).toBe(true);
    } finally {
      restore(s);
    }
  });

  it("RESULTS_DB_PATH outranks the flip (an explicit deploy config always wins)", () => {
    const s = snapshot();
    try {
      process.env.VERCEL = "1";
      process.env.RESULTS_DB_PATH = "/mnt/volume/jev.db";
      expect(resultsDbPath()).toBe("/mnt/volume/jev.db");
      process.env.RESULTS_DB_PATH = "relative/jev.db";
      expect(resultsDbPath()).toBe(join(process.cwd(), "relative/jev.db"));
      process.env.RESULTS_DB_PATH = "   ";
      expect(resultsDbPath()).toBe(join(tmpdir(), "jev-results.db")); // blank ≠ a path
    } finally {
      restore(s);
    }
  });

  it("the flipped store is REAL: open + save + read-back under VERCEL=1 (tmp lives)", () => {
    const s = snapshot();
    try {
      process.env.VERCEL = "1";
      process.env.RESULTS_DB_PATH = join(tmpdir(), `jev-deploy-probe-${process.pid}.db`);
      const db = openResultsDb();
      try {
        const payload = { items: [{ id: "a", ok: true }] };
        const run = saveBatchRun(db, {
          lane: "deploy-probe",
          payload,
          guard: (p) => !!p && typeof p === "object" && Array.isArray((p as any).items),
          summarize: (p) => ({
            compared: (p as any).items.length,
            errors: (p as any).items.filter((i: any) => !i.ok).length,
          }),
        });
        const back = loadLatestRun(db, "deploy-probe", (p) =>
          !!p && typeof p === "object" && Array.isArray((p as any).items),
        );
        expect(back?.runId).toBe(run.runId);
        expect(back?.summary).toEqual({ compared: 1, errors: 0 });
      } finally {
        closeResultsDb(db);
      }
      // The probe leaves no litter: /tmp is shared state, clean up after.
      for (const suffix of ["", "-wal", "-shm", "-journal"]) {
        try {
          unlinkSync(process.env.RESULTS_DB_PATH! + suffix);
        } catch {
          /* already gone — fine */
        }
      }
    } finally {
      restore(s);
    }
  });
});
