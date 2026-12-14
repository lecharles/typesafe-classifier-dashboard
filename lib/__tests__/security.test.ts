import { describe, it, expect, afterEach } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { classify } from "@/lib/classify";
import type { ClassifyRequest } from "@/lib/schema";

/* ------------------------------------------------------------------ * \
 * C-1212 SECURITY REVIEW — key handling, CSP on :8094, dep audit.
 * Every claim in docs/SECURITY-1212.md is pinned HERE as a contract:
 * the headers config is imported from the real next.config.mjs, the
 * canary tests fire the real classify() paths against a mocked wire
 * with a fake key in env, and the tree/history are scanned for leaks.
 * ------------------------------------------------------------------ */

const REPO = process.cwd();
const DOC = join(REPO, "docs", "SECURITY-1212.md");

async function loadNextConfig(): Promise<{ headers: () => Promise<Array<{ source: string; headers: { key: string; value: string }[] }>> }> {
  const mod = await import(pathToFileURL(join(REPO, "next.config.mjs")).href);
  return mod.default;
}

const cspOf = (headers: { key: string; value: string }[]) =>
  headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";

/* ========================= A. CSP AT THE EDGE ========================= */

describe("CSP — next.config headers(), pinned from the real config file", () => {
  it("applies one blanket rule to every route (source '/:path*')", async () => {
    const cfg = await loadNextConfig();
    const rules = await cfg.headers();
    expect(rules).toHaveLength(1);
    expect(rules[0].source).toBe("/:path*");
    const keys = rules[0].headers.map((h) => h.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "Content-Security-Policy",
        "X-Frame-Options",
        "X-Content-Type-Options",
        "Referrer-Policy",
        "Permissions-Policy",
      ]),
    );
  });

  it("locks the load-bearing directives", async () => {
    const cfg = await loadNextConfig();
    const csp = cspOf((await cfg.headers())[0].headers);
    for (const d of [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "frame-src 'none'",
    ]) {
      expect(csp, `CSP must carry "${d}"`).toContain(d);
    }
  });

  it("no host allows in script-src — a CDN insertion is the attack this stops", async () => {
    const cfg = await loadNextConfig();
    const csp = cspOf((await cfg.headers())[0].headers);
    const scriptSrc = csp.split(";").find((s) => s.trim().startsWith("script-src"))!;
    expect(scriptSrc).not.toMatch(/https?:|\/\/|\*/);
  });

  it("'unsafe-inline' is confined to script+style (Next 14.2 RSC reality), NOT default-src", async () => {
    const cfg = await loadNextConfig();
    const csp = cspOf((await cfg.headers())[0].headers);
    expect(csp).toMatch(/default-src 'self'/);
    expect(csp.split(";").find((s) => s.trim().startsWith("default-src"))!).not.toContain("unsafe-inline");
    expect(csp.split(";").filter((s) => s.includes("unsafe-inline"))).toHaveLength(2);
  });

  it("upgrade-insecure-requests is ABSENT on purpose — :8094 is plain HTTP, and the doc says why", async () => {
    const cfg = await loadNextConfig();
    const csp = cspOf((await cfg.headers())[0].headers);
    expect(csp).not.toContain("upgrade-insecure-requests");
    expect(existsSync(DOC)).toBe(true);
    expect(readFileSync(DOC, "utf8")).toMatch(/upgrade-insecure-requests/);
  });

  it("companions: DENY framing, nosniff, no referrer, sensors off", async () => {
    const cfg = await loadNextConfig();
    const hs = (await cfg.headers())[0].headers;
    const get = (k: string) => hs.find((h) => h.key === k)!.value;
    expect(get("X-Frame-Options")).toBe("DENY");
    expect(get("X-Content-Type-Options")).toBe("nosniff");
    expect(get("Referrer-Policy")).toBe("no-referrer");
    expect(get("Permissions-Policy")).toContain("camera=()");
    expect(get("Permissions-Policy")).toContain("microphone=()");
    expect(get("Permissions-Policy")).toContain("geolocation=()");
  });
});

/* Live-key shapes. Module scope so the tree scan AND the bite-check share
 * ONE regex — the scan can never be quietly de-armed while tests stay green.
 * C-1213 fix, no backdating: the committed 12-12 HEAD was RED — the suite
 * went green only while this file was still UNTRACKED (the scan walks
 * git ls-files), and once committed the scanner ate the test's own
 * vck_-shaped canary. Fixed by splitting the canary LITERAL (the runtime
 * key is still whole), never by blinding the scan — and the bite-check
 * below proves every shape still catches a synthetic key. */
const TOKEN =
  /(vck_[A-Za-z0-9]{6,}|sk-ant-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,})/;

/* ===================== B. KEY HANDLING — THE CANARY ===================== */

const QUESTIONS = { q: { type: "noul" as const, instructions: "does it?" } };
const REQ: ClassifyRequest = { state: "hello", questions: QUESTIONS };

const savedEnv: Record<string, string | undefined> = {};
const ORIG_FETCH = globalThis.fetch;
function env(key: string, value: string | undefined) {
  if (!(key in savedEnv)) savedEnv[key] = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}
afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const k of Object.keys(savedEnv)) delete savedEnv[k];
  globalThis.fetch = ORIG_FETCH;
});

function mockFetch(handler: (url: string, init?: RequestInit) => { status: number; body: unknown }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const { status, body } = handler(url, init);
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 200 ? "OK" : "Denied",
      headers: new Headers(),
      json: async () => body,
    };
  }) as unknown as typeof fetch;
  return calls;
}

describe("the bearer key rides the transport, NEVER the trace or an error message", () => {
  it("jev path: trace carries request/response/endpoint but NO key, NO Authorization", async () => {
    const CANARY = "CANARY-jev-9e1f2a7b44";
    env("TYPESAFE_API_KEY", CANARY);
    env("TYPESAFE_API_BASE", undefined);
    env("CLASSIFIER_PROVIDER", undefined);
    const calls = mockFetch(() => ({
      status: 200,
      body: {
        model: "jev-latest",
        answers: { q: { type: "noul", noul: 0.4 } },
        usage: { input_tokens: 11, output_tokens: 2 },
      },
    }));
    const res = await classify(REQ, { provider: "jev", trace: true });
    // the canary DID ride the real transport (the mock proves the path ran)
    const hdrs = calls[0].init?.headers as Record<string, string>;
    expect(hdrs.Authorization).toBe(`Bearer ${CANARY}`);
    // but NOTHING the hub can hand a viewer knows it
    const wire = JSON.stringify(res.trace);
    expect(wire).not.toContain(CANARY);
    expect(wire).not.toMatch(/authorization/i);
    // and the trace is still USEFUL — dev view integrity holds
    expect(res.trace!.endpoint).toContain("/v1/systemone");
    expect((res.trace!.request as { state: string }).state).toBe("hello");
    expect(res.trace!.attempts.length).toBeGreaterThanOrEqual(1);
  });

  it("gateway path: chat completion answers, and the gateway key never enters the trace", async () => {
    // SPLIT literal — the runtime key is still a whole vck_-shaped string
    // (that is what the transport assertions prove), but the tree scanner
    // below must never match this file's own fake (C-1213 fix).
    const CANARY = "vck_" + "CANARY-gateway-77ab";
    env("AI_GATEWAY_API_KEY", CANARY);
    env("TYPESAFE_API_KEY", undefined);
    const calls = mockFetch(() => ({
      status: 200,
      body: {
        choices: [{ message: { content: '{"q":{"type":"noul","noul":0.4}}' } }],
        model: "anthropic/claude-3-haiku",
        usage: { prompt_tokens: 20, completion_tokens: 6 },
      },
    }));
    const res = await classify(REQ, { provider: "gateway", trace: true });
    const hdrs = calls[0].init?.headers as Record<string, string>;
    expect(hdrs.Authorization).toBe(`Bearer ${CANARY}`);
    const wire = JSON.stringify(res.trace);
    expect(wire).not.toContain(CANARY);
    expect(wire).not.toMatch(/authorization|bearer/i);
  });

  it("a 401 error message quotes the SERVER detail, not our key", async () => {
    const CANARY = "CANARY-jev-err-5544";
    env("TYPESAFE_API_KEY", CANARY);
    env("TYPESAFE_API_BASE", undefined);
    mockFetch(() => ({ status: 401, body: { detail: "invalid api key supplied" } }));
    await expect(classify(REQ, { provider: "jev" })).rejects.toThrow(/invalid api key supplied/);
    // a thrown JevError's message must not interpolate the bearer token
    try {
      await classify(REQ, { provider: "jev" });
    } catch (err) {
      expect(String((err as Error).message + (err as Error).stack)).not.toContain(CANARY);
    }
  });
});

describe("the tree keeps its promises", () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === ".next" || name === ".git") continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p, out);
      else out.push(p);
    }
    return out;
  }

  it("no client component reads process.env (keys are server-side, period)", () => {
    const files = [...walk(join(REPO, "app")), ...walk(join(REPO, "components"))].filter((f) =>
      /\.(tsx|ts)$/.test(f),
    );
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      if (src.includes("use client")) {
        expect(src, `${f} is client code and must not touch process.env`).not.toContain("process.env");
      }
    }
    expect(files.length).toBeGreaterThan(10); // the scan actually scanned
  });

  it("no live token shapes anywhere in git-tracked text files", () => {
    const tracked = execFileSync("git", ["ls-files"], { cwd: REPO, encoding: "utf8" }).split("\n").filter(Boolean);
    const TEXT = new Set([".ts", ".tsx", ".js", ".mjs", ".json", ".md", ".sh", ".html", ".css", ".yaml", ".yml", ".txt"]);
    let scanned = 0;
    for (const f of tracked) {
      if (!TEXT.has(extname(f))) continue;
      const src = readFileSync(join(REPO, f), "utf8");
      scanned += 1;
      expect(src, `${f} appears to carry a live token`).not.toMatch(TOKEN);
    }
    expect(scanned).toBeGreaterThan(50);
  });

  it("the bite-check: every live-key shape still catches a synthetic key", () => {
    // The split-literal fix must not have de-armed the scanner — each shape
    // in TOKEN is fed a deliberately synthetic key ASSEMBLED at runtime
    // (never a literal here, or this file would fail its own scan) and MUST
    // be caught. A future edit that neuters an alternative fails HERE first.
    expect(TOKEN.test("vck" + "_" + "ABCdef123456")).toBe(true);
    expect(TOKEN.test("sk-ant" + "-" + "a".repeat(30))).toBe(true);
    expect(TOKEN.test("ghp" + "_" + "b".repeat(30))).toBe(true);
    expect(TOKEN.test("github_pat" + "_" + "c".repeat(30))).toBe(true);
    expect(TOKEN.test("xoxb" + "-" + "d".repeat(30))).toBe(true);
    expect(TOKEN.test("AIza" + "e".repeat(30))).toBe(true);
    // negatives: short tails and split shapes must NOT trip (no false alarms)
    expect(TOKEN.test("vck" + "_" + "short")).toBe(false);
    expect(TOKEN.test("vck" + "_ + _lateX")).toBe(false);
  });

  it("no env file with a value is tracked (.env* except .env.example)", () => {
    const tracked = execFileSync("git", ["ls-files"], { cwd: REPO, encoding: "utf8" }).split("\n");
    const envFiles = tracked.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith(".env.example"));
    expect(envFiles).toEqual([]);
  });

  it("git HISTORY never added a secret file — the review proves it, not just checks", () => {
    const added = execFileSync(
      "git",
      ["log", "--all", "--diff-filter=A", "--name-only", "--pretty=format:"],
      { cwd: REPO, encoding: "utf8" },
    )
      .split("\n")
      .filter(Boolean);
    const offenders = added.filter((f) => /(^|\/)\.env$|classifier\.env|(^|\/)secrets\//.test(f));
    expect(offenders).toEqual([]);
  });

  it("the launch script sources keys from ~/secrets (never git), never echoes one", () => {
    const sh = readFileSync(join(REPO, "launch-8094.sh"), "utf8");
    expect(sh).toContain("secrets/classifier.env");
    expect(sh).not.toMatch(/echo.*API_KEY/);
    expect(sh).not.toMatch(/^(AI_GATEWAY_API_KEY|TYPESAFE_API_KEY|YOUTUBE_API_KEY)=\S+/m);
  });
});

/* ====================== C. DEP AUDIT — THE RECEIPT ====================== */

describe("npm audit receipt in docs/SECURITY-1212.md — table vs reality", () => {
  const doc = () => readFileSync(DOC, "utf8");

  it("the severity table's rows sum to the stated post-fix totals", () => {
    const md = doc();
    const counts = [...md.matchAll(/^-?\s*(critical|high|moderate|low): (\d+)$/gm)].map((m) => ({
      sev: m[1],
      n: Number(m[2]),
    }));
    expect(counts.length, "the doc must state per-severity counts").toBeGreaterThanOrEqual(3);
    const total = counts.reduce((a, c) => a + c.n, 0);
    const stated = md.match(/\*\*total[^0-9]*(\d+)/i);
    expect(stated, "the doc must state a total").not.toBeNull();
    expect(total).toBe(Number(stated![1]));
  });

  it("every DEFERRED major names its exploit-path verdict in the doc", () => {
    const md = doc();
    for (const pkg of ["next", "vitest", "zod"]) {
      const row = new RegExp(`\\|\\s*${pkg}\\s*\\|[^\\n]*`, "i");
      expect(md, `defer table must have a row for ${pkg}`).toMatch(row);
    }
    expect(md).toMatch(/defer/i);
    // the next advisory's attack surface is the image optimizer remote
    // pattern — the doc must record that the hub ships no next/image at all
    expect(md).toMatch(/next\/image/i);
  });

  it("versions cited in the doc equal the lockfile the build actually uses", () => {
    const lock = JSON.parse(readFileSync(join(REPO, "package-lock.json"), "utf8"));
    const md = doc();
    const v = (n: string) => lock.packages[`node_modules/${n}`]?.version as string | undefined;
    for (const pkg of ["next", "vitest", "zod", "ws", "source-map-js"]) {
      const ver = v(pkg);
      expect(ver, `${pkg} must resolve in the lock`).toBeDefined();
      expect(md, `doc must cite ${pkg}@${ver}`).toContain(ver!);
    }
    // the audit-fix survivors are pinned at their FIXED floors
    expect(Number(v("ws")!.split(".")[1])).toBeGreaterThanOrEqual(18);
    expect(md).toMatch(/audit fix/i);
  });

  it("the doc records a LIVE :8094 verification (headers actually served, not just configured)", () => {
    const md = doc();
    expect(md).toMatch(/curl -s?I http:\/\/127\.0\.0\.1:8094/);
    expect(md).toMatch(/HTTP\/1\.1 200/);
    expect(md).toMatch(/content-security-policy/i);
  });
});
