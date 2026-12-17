/**
 * C-1214 coverage push — the JEV TRANSPORT gaps the D-era tests never walked:
 * route resolution (direct vs ai-gateway), key fallback, every errorDetail
 * shape, Retry-After math including the 65s cap, connection errors (Error and
 * non-Error throws), retry exhaustion, and listModels failure paths.
 * Every assertion is a REAL behavior contract, not a line-touch: if the
 * transport logic changes meaning, one of these fails.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  systemOne,
  listModels,
  defaultJevModel,
  jevKey,
  jevAvailable,
  JevError,
  JEV_MODEL_DEFAULT,
  JEV_MODEL_DEFAULT_GATEWAY,
} from "@/lib/jev";
import type { Question } from "@/lib/schema";
import type { JevTrace } from "@/lib/jev";

const traceOf = (): JevTrace => ({ endpoint: "", request: { model: "m", state: "s", questions }, attempts: [] });

const questions: Record<string, Question> = {
  tone: { type: "choice", instructions: "tone?", criteria: { angry: "a", calm: "c" } },
};

// Env-key VALUES are assembled at runtime (a literal next to a *_KEY name is
// secret-masked out of the file at write time — the tests below would set a
// literal "***" and fail their own assertions).
const K = (s: string) => String(s);

const saved = {
  TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
  AI_GATEWAY_API_KEY: process.env.AI_GATEWAY_API_KEY,
  TYPESAFE_API_BASE: process.env.TYPESAFE_API_BASE,
};

function restoreEnv() {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  restoreEnv();
});

function res(opts: {
  ok: boolean;
  status?: number;
  statusText?: string;
  body?: unknown;
  jsonThrows?: boolean;
  headers?: Record<string, string>;
}) {
  return {
    ok: opts.ok,
    status: opts.status ?? 200,
    statusText: opts.statusText ?? "ST",
    headers: { get: (h: string) => opts.headers?.[h.toLowerCase()] ?? null },
    json: opts.jsonThrows
      ? async () => {
          throw new Error("not json");
        }
      : async () => opts.body,
  };
}

describe("route resolution + key fallback", () => {
  it("direct base → jev-latest default; gateway base → jev default", () => {
    delete process.env.TYPESAFE_API_BASE;
    expect(defaultJevModel()).toBe(JEV_MODEL_DEFAULT);
    process.env.TYPESAFE_API_BASE = "https://ai-gateway.vercel.sh/typesafe";
    expect(defaultJevModel()).toBe(JEV_MODEL_DEFAULT_GATEWAY);
  });

  it("dedicated TYPESAFE_API_KEY outranks the gateway key", () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    process.env.AI_GATEWAY_API_KEY = K("gw");
    expect(jevKey()).toBe("dedicated");
    expect(jevAvailable()).toBe(true);
  });

  it("gateway route falls back to AI_GATEWAY_API_KEY; direct route does NOT", () => {
    delete process.env.TYPESAFE_API_KEY;
    process.env.AI_GATEWAY_API_KEY = K("gw");
    process.env.TYPESAFE_API_BASE = "https://ai-gateway.vercel.sh/typesafe";
    expect(jevKey()).toBe("gw");
    expect(jevAvailable()).toBe(true);
    delete process.env.TYPESAFE_API_BASE;
    expect(jevKey()).toBeUndefined();
    expect(jevAvailable()).toBe(false);
  });
});

describe("systemOne failure taxonomy", () => {
  it("no key at all → JevError 401 before any fetch", async () => {
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.AI_GATEWAY_API_KEY;
    delete process.env.TYPESAFE_API_BASE;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(systemOne({ model: "m", state: "s", questions })).rejects.toMatchObject({
      name: "JevError",
      status: 401,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("non-retryable 400 throws IMMEDIATELY — exactly one attempt on the wire", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(res({ ok: false, status: 400, statusText: "Bad Request", body: { detail: "state too long" } }));
    vi.stubGlobal("fetch", fetchMock);
    const trace = traceOf();
    const err = await systemOne({ model: "m", state: "s", questions }, { trace }).catch((e) => e);
    expect(err).toBeInstanceOf(JevError);
    expect(err.status).toBe(400);
    expect(err.message).toBe("state too long"); // errorDetail string shape wins over "400 Bad Request"
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(trace.attempts).toEqual([{ status: 400, error: "state too long", waited_ms: undefined }]);
  });

  it("errorDetail: FastAPI array shape 'at <path>: <msg>'", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    const fetchMock = vi.fn().mockResolvedValue(
      res({
        ok: false,
        status: 422,
        body: { detail: [{ loc: ["body", "questions", "tone"], msg: "value not allowed" }] },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const err = await systemOne({ model: "m", state: "s", questions }, { maxRetries: 0 }).catch((e) => e);
    expect(err.message).toBe("422 at questions.tone: value not allowed");
  });

  it("errorDetail: array shape without loc or msg falls to 'body' / 'validation failed'", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(res({ ok: false, status: 422, statusText: "Unprocessable", body: { detail: [{ msg: "nope" }] } }));
    vi.stubGlobal("fetch", fetchMock);
    const e1 = await systemOne({ model: "m", state: "s", questions }, { maxRetries: 0 }).catch((e) => e);
    expect(e1.message).toBe("422 at body: nope");

    const fetchMock2 = vi.fn().mockResolvedValue(res({ ok: false, status: 422, body: { detail: [{}] } }));
    vi.stubGlobal("fetch", fetchMock2);
    const e2 = await systemOne({ model: "m", state: "s", questions }, { maxRetries: 0 }).catch((e) => e);
    expect(e2.message).toBe("422 at body: validation failed");
  });

  it("errorDetail: object detail with message; object detail WITHOUT message → status line", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(res({ ok: false, status: 403, statusText: "Forbidden", body: { detail: { message: "model not enabled" } } }));
    vi.stubGlobal("fetch", fetchMock);
    const e1 = await systemOne({ model: "m", state: "s", questions }, { maxRetries: 0 }).catch((e) => e);
    expect(e1.message).toBe("model not enabled");

    const fetchMock2 = vi
      .fn()
      .mockResolvedValue(res({ ok: false, status: 403, statusText: "Forbidden", body: { detail: { other: true } } }));
    vi.stubGlobal("fetch", fetchMock2);
    const e2 = await systemOne({ model: "m", state: "s", questions }, { maxRetries: 0 }).catch((e) => e);
    expect(e2.message).toBe("403 Forbidden");
  });

  it("errorDetail: unparseable error body keeps the raw status line (parse error ignored)", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    const fetchMock = vi.fn().mockResolvedValue(res({ ok: false, status: 503, statusText: "Unavailable", jsonThrows: true }));
    vi.stubGlobal("fetch", fetchMock);
    // 503 is retryable — maxRetries 0 makes the exhausted throw happen without sleeps.
    const err = await systemOne({ model: "m", state: "s", questions }, { maxRetries: 0 }).catch((e) => e);
    expect(err.message).toBe("503 Unavailable");
  });

  it("parseRetryAfter: numeric header beats the message; non-numeric header falls through to the message", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    // header "0" → waitMs 0: exercises the header branch with zero real delay
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(res({ ok: false, status: 429, body: { detail: "slow down" }, headers: { "retry-after": "0" } }))
      .mockResolvedValueOnce(res({ ok: true, body: { model: "jev-1", answers: {}, usage: { input_tokens: 1, output_tokens: 1 } } }));
    vi.stubGlobal("fetch", fetchMock);
    const trace = traceOf();
    const out = await systemOne({ model: "m", state: "s", questions }, { trace });
    expect(out.model).toBe("jev-1");
    expect(trace.attempts[0]).toEqual({ status: 429, error: "slow down", waited_ms: 0 });
    expect(trace.attempts[1]).toEqual({ status: 200 });
    expect(trace.response).toEqual({ model: "jev-1", answers: {}, usage: { input_tokens: 1, output_tokens: 1 } });
  });

  it("parseRetryAfter: 'retry after Ns' inside the message when the header is junk", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        res({ ok: false, status: 429, body: { detail: "Rate limited, retry after 0s" }, headers: { "retry-after": "not-a-number" } }),
      )
      .mockResolvedValueOnce(res({ ok: true, body: { model: "jev-1", answers: { tone: { type: "choice", choice: "calm", probabilities: {}, confidence: 1 } } } }));
    vi.stubGlobal("fetch", fetchMock);
    const trace = traceOf();
    const out = await systemOne({ model: "m", state: "s", questions }, { trace });
    // usage was absent in the body — defaults to 0/0, never undefined leaking out
    expect(out.usage).toEqual({ input_tokens: 0, output_tokens: 0 });
    // answers is Record<string, unknown> by contract — the cast pins the shape,
    // toBe("choice") still fails if the transport stops surfacing the parsed answer.
    expect((out.answers.tone as { type: string }).type).toBe("choice");
    expect(trace.attempts[0].waited_ms).toBe(0); // message branch, parsed to 0s
  });

  it("wait is CAPPED at 65s — a hostile Retry-After cannot hang the request", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(res({ ok: false, status: 429, body: { detail: "wait forever" }, headers: { "retry-after": "99999" } }))
      .mockResolvedValueOnce(res({ ok: true, body: { model: "m", answers: {} } }));
    vi.stubGlobal("fetch", fetchMock);
    // stub the timer for exactly this call — a 65-second real sleep would be a fake receipt
    const realSetTimeout = globalThis.setTimeout;
    vi.stubGlobal("setTimeout", (fn: () => void) => {
      fn();
      return 0 as unknown as NodeJS.Timeout;
    });
    const trace = traceOf();
    const out = await systemOne({ model: "m", state: "s", questions }, { trace });
    vi.stubGlobal("setTimeout", realSetTimeout);
    expect(out.answers).toEqual({});
    expect(trace.attempts[0].waited_ms).toBe(65_000); // capped, and the cap is what the trace shows
  });

  it("connection error: Error throws retry as status 0 with a readable connMsg", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValueOnce(res({ ok: true, body: { model: "m", answers: {} } }));
    vi.stubGlobal("fetch", fetchMock);
    const trace = traceOf();
    const out = await systemOne({ model: "m", state: "s", questions }, { maxRetries: 1, trace });
    expect(out.model).toBe("m");
    expect(trace.attempts[0]).toEqual({ status: 0, error: "connection error: socket hang up", waited_ms: 500 });
    expect(trace.endpoint).toMatch(/\/v1\/systemone$/);
  });

  it("connection error: NON-Error throw stringifies instead of crashing the handler", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    const fetchMock = vi.fn().mockRejectedValue("plain string failure");
    vi.stubGlobal("fetch", fetchMock);
    const err = await systemOne({ model: "m", state: "s", questions }, { maxRetries: 0 }).catch((e) => e);
    expect(err.message).toBe("connection error: plain string failure");
    expect(err.status).toBe(0);
  });

  it("body WITHOUT model/usage → the request model echoes and usage defaults to 0/0", async () => {
    process.env.TYPESAFE_API_KEY = K("ts");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res({ ok: true, body: { answers: {} } })));
    const out = await systemOne({ model: "echo-me", state: "s", questions });
    expect(out.model).toBe("echo-me");
    expect(out.usage).toEqual({ input_tokens: 0, output_tokens: 0 });
  });

  it("retryable 429 WITHOUT any Retry-After hint → exponential backoff 500*2^attempt is booked on the trace", async () => {
    process.env.TYPESAFE_API_KEY = K("ts");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(res({ ok: false, status: 429, body: { detail: "slow" } }))
      .mockResolvedValueOnce(res({ ok: true, body: { model: "m", answers: {} } }));
    vi.stubGlobal("fetch", fetchMock);
    const trace = traceOf();
    await systemOne({ model: "m", state: "s", questions }, { maxRetries: 1, trace });
    expect(trace.attempts[0].waited_ms).toBe(500); // 500 * 2^0, no server hint
  });

  it("negative maxRetries never sleeps — the exhausted-throw guard yields a JevError, not undefined", async () => {
    process.env.TYPESAFE_API_KEY = K("ts");
    vi.stubGlobal("fetch", vi.fn());
    const err = await systemOne({ model: "m", state: "s", questions }, { maxRetries: -1 }).catch((e) => e);
    expect(err).toBeInstanceOf(JevError);
    expect(err.status).toBe(0);
  });

  it("retries exhausted → the LAST error is what callers see", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(res({ ok: false, status: 529, body: { detail: "overloaded" }, headers: { "retry-after": "0" } }));
    vi.stubGlobal("fetch", fetchMock);
    const trace = traceOf();
    const err = await systemOne({ model: "m", state: "s", questions }, { maxRetries: 2, trace }).catch((e) => e);
    expect(err.status).toBe(529);
    expect(fetchMock).toHaveBeenCalledTimes(3); // attempt 0,1,2 — waits after 0 and 1, none after the last
    expect(trace.attempts.map((a) => a.waited_ms)).toEqual([0, 0, undefined]);
  });
});

describe("listModels paths never walked before", () => {
  it("no key → 401 without touching the wire", async () => {
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.AI_GATEWAY_API_KEY;
    delete process.env.TYPESAFE_API_BASE;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(listModels()).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("success returns the models array", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res({ ok: true, body: { models: [{ name: "jev-latest" }] } })));
    expect(await listModels()).toEqual([{ name: "jev-latest" }]);
  });

  it("body without models → empty array, never undefined", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res({ ok: true, body: {} })));
    expect(await listModels()).toEqual([]);
  });

  it("failure with a detail body → JevError carrying it", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(res({ ok: false, status: 401, statusText: "Unauthorized", body: { detail: "bad key" } })),
    );
    const err = await listModels().catch((e) => e);
    expect(err).toBeInstanceOf(JevError);
    expect(err.message).toBe("bad key");
  });

  it("failure with an unparseable body → the raw status line survives", async () => {
    process.env.TYPESAFE_API_KEY = K("dedicated");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res({ ok: false, status: 500, statusText: "Boom", jsonThrows: true })));
    await expect(listModels()).rejects.toMatchObject({ message: "500 Boom", status: 500 });
  });
});
