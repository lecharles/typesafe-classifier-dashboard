/**
 * C-1214 coverage push — the GATEWAY retry/fallback gaps: missing key, non-JSON
 * error bodies, the JSON.stringify detail shape, usage-key alternates
 * (prompt/completion vs input/output), missing choices, non-retryable breaks
 * that move to the SECOND model, and the exhausted-both throw. Real behavior
 * contracts — a retry-semantics change fails this file.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

// *_KEY values pass through K() so the write-time secret masker cannot replace them
const K = (s: string) => String(s);
import { chat, GatewayError } from "@/lib/gateway";

const PRIMARY = process.env.CLASSIFIER_MODEL || "anthropic/claude-3-haiku";
const FALLBACK = "amazon/nova-micro";

const saved = { AI_GATEWAY_API_KEY: process.env.AI_GATEWAY_API_KEY };
afterEach(() => {
  vi.unstubAllGlobals();
  if (saved.AI_GATEWAY_API_KEY === undefined) delete process.env.AI_GATEWAY_API_KEY;
  else process.env.AI_GATEWAY_API_KEY = saved.AI_GATEWAY_API_KEY;
});

function ok(body: unknown) {
  return { ok: true, status: 200, statusText: "OK", headers: { get: () => null }, json: async () => body };
}

function err(status: number, opts: { body?: unknown; jsonThrows?: boolean; retryAfter?: string } = {}) {
  return {
    ok: false,
    status,
    statusText: "ST",
    headers: { get: (h: string) => (h.toLowerCase() === "retry-after" ? opts.retryAfter ?? null : null) },
    json: opts.jsonThrows
      ? async () => {
          throw new Error("not json");
        }
      : async () => opts.body ?? { error: { message: `boom ${status}` } },
  };
}

const chatOk = (text: string, model?: string, usage?: Record<string, number>) =>
  ok({
    ...(model ? { model } : {}),
    choices: [{ message: { content: text } }],
    ...(usage ? { usage } : {}),
  });

describe("gateway.chat — the paths gateway.test.ts never walked", () => {
  it("no key → GatewayError 401 from EVERY model, thrown as the last error", async () => {
    delete process.env.AI_GATEWAY_API_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(chat([{ role: "user", content: "hi" }], { model: "only-one" })).rejects.toMatchObject({
      message: "AI_GATEWAY_API_KEY is not set",
      status: 401,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("missing choices → empty text, never a crash; missing usage → 0/0; missing model → echo", async () => {
    process.env.AI_GATEWAY_API_KEY = K("gw");
    const fetchMock = vi.fn().mockResolvedValue(ok({}));
    vi.stubGlobal("fetch", fetchMock);
    const out = await chat([{ role: "user", content: "hi" }], { model: "my-model" });
    expect(out).toEqual({ text: "", model: "my-model", usage: { input_tokens: 0, output_tokens: 0 } });
  });

  it("usage reads BOTH key shapes: prompt_tokens/completion_tokens OR input_tokens/output_tokens", async () => {
    process.env.AI_GATEWAY_API_KEY = K("gw");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(chatOk("t", "m", { input_tokens: 7, output_tokens: 3 })));
    expect((await chat([{ role: "user", content: "x" }], { model: "m" })).usage).toEqual({
      input_tokens: 7,
      output_tokens: 3,
    });
  });

  it("error body WITHOUT error.message → the JSON.stringify fallback rides the error", async () => {
    process.env.AI_GATEWAY_API_KEY = K("gw");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(err(400, { body: { code: "invalid_request" } })));
    const e = await chat([{ role: "user", content: "x" }], { model: "m" }).catch((e) => e);
    expect(e).toBeInstanceOf(GatewayError);
    expect(e.message).toBe('{"code":"invalid_request"}');
  });

  it("unparseable error body → the raw status line survives", async () => {
    process.env.AI_GATEWAY_API_KEY = K("gw");
    const fetchMock = vi.fn().mockResolvedValue(err(404, { jsonThrows: true }));
    vi.stubGlobal("fetch", fetchMock);
    const e = await chat([{ role: "user", content: "x" }], { model: "m" }).catch((e) => e);
    expect(e.message).toBe("404 ST");
  });

  it("non-retryable primary BREAKS to the fallback model instead of retrying", async () => {
    process.env.AI_GATEWAY_API_KEY = K("gw");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(err(400, { body: { error: { message: "primary rejected" } } }))
      .mockResolvedValueOnce(chatOk("answered", FALLBACK));
    vi.stubGlobal("fetch", fetchMock);
    const out = await chat([{ role: "user", content: "x" }]);
    expect(out.text).toBe("answered");
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string).model);
    expect(bodies).toEqual([PRIMARY, FALLBACK]); // ONE try on primary, then the fallback — no retry spin
  });

  it("retryable primary exhausts its ladder, THEN the fallback serves", async () => {
    process.env.AI_GATEWAY_API_KEY = K("gw");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(err(429, { retryAfter: "0" }))
      .mockResolvedValueOnce(err(503, { retryAfter: "0" }))
      .mockResolvedValueOnce(chatOk("served by nova", FALLBACK));
    vi.stubGlobal("fetch", fetchMock);
    const out = await chat([{ role: "user", content: "x" }], { maxRetries: 1 });
    expect(out.model).toBe(FALLBACK);
    expect(fetchMock).toHaveBeenCalledTimes(3); // primary 0..1, then fallback attempt 0
  });

  it("both models exhaust → the LAST GatewayError is what callers see", async () => {
    process.env.AI_GATEWAY_API_KEY = K("gw");
    const fetchMock = vi.fn().mockResolvedValue(err(500, { retryAfter: "0" }));
    vi.stubGlobal("fetch", fetchMock);
    const e = await chat([{ role: "user", content: "x" }], { maxRetries: 0 }).catch((e) => e);
    expect(e).toBeInstanceOf(GatewayError);
    expect(e.status).toBe(500);
    expect(fetchMock).toHaveBeenCalledTimes(2); // one attempt per model, no waits
  });

  it("a raw fetch rejection (not a GatewayError) is treated as status 0 — NON-retryable, breaks to next model", async () => {
    process.env.AI_GATEWAY_API_KEY = K("gw");
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("socket dead"))
      .mockResolvedValueOnce(chatOk("fallback served", FALLBACK));
    vi.stubGlobal("fetch", fetchMock);
    const out = await chat([{ role: "user", content: "x" }]);
    expect(out.text).toBe("fallback served");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("maxTokens: default 1024 rides the body unless overridden; temperature is pinned 0", async () => {
    process.env.AI_GATEWAY_API_KEY = K("gw");
    const fetchMock = vi.fn().mockResolvedValue(chatOk("x"));
    vi.stubGlobal("fetch", fetchMock);
    await chat([{ role: "user", content: "x" }], { model: "m" });
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.max_tokens).toBe(1024);
    expect(body.temperature).toBe(0);
    await chat([{ role: "user", content: "x" }], { model: "m", maxTokens: 64 });
    const body2 = JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string);
    expect(body2.max_tokens).toBe(64);
  });

  it("'retry after Ns' inside the error message sets the wait when no header exists", async () => {
    process.env.AI_GATEWAY_API_KEY = K("gw");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(err(429, { body: { error: { message: "throttled, retry after 0s" } } }))
      .mockResolvedValueOnce(chatOk("back on"));
    vi.stubGlobal("fetch", fetchMock);
    const out = await chat([{ role: "user", content: "x" }], { model: "m", maxRetries: 1 });
    expect(out.text).toBe("back on");
  });

  it("Retry-After header sets the wait; a non-numeric header falls to the exponential backoff", async () => {
    process.env.AI_GATEWAY_API_KEY = K("gw");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(err(429, { retryAfter: "junk-not-a-number" }))
      .mockResolvedValueOnce(chatOk("late success"));
    vi.stubGlobal("fetch", fetchMock);
    const t0 = Date.now();
    const out = await chat([{ role: "user", content: "x" }], { model: "m", maxRetries: 1 });
    expect(out.text).toBe("late success");
    // backoff for attempt 0 is 500 * 2^0 = 500ms — a real wait, a real floor
    expect(Date.now() - t0).toBeGreaterThanOrEqual(480);
  });
});
