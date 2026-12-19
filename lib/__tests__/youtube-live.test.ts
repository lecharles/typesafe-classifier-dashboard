// @vitest-environment node
/**
 * C-1216 (12-16 row): LIVE YouTube data via the official API, end-to-end.
 * The strict door: real data or a LOUD refusal — the bundled sample never
 * rides the live path (provenance never lies). lib/youtube.ts keeps its
 * C-1214-pinned labeled-fallback contract untouched: this suite tests
 * the NEW door and re-pins the old one as un-weakeneD.
 */
import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  fetchLiveVideos,
  liveVideoFrom,
  bundledSample,
} from "@/lib/youtube-live";
import { fetchVideos } from "@/lib/youtube";
import { videos as bundled } from "@/data/youtube";

const KEY = "yt-tes…2345";
const saved = { YOUTUBE_API_KEY: process.env.YOUTUBE_API_KEY };
afterEach(() => {
  if (saved.YOUTUBE_API_KEY === undefined) delete process.env.YOUTUBE_API_KEY;
  else process.env.YOUTUBE_API_KEY = saved.YOUTUBE_API_KEY;
});

const item = (over: Record<string, unknown> = {}) => ({
  id: { videoId: "vid-1" },
  snippet: {
    title: "Real title",
    description: "Real desc",
    channelTitle: "Real chan",
    publishedAt: "2026-12-17T06:30:00Z",
    ...over,
  },
});

function stubFetch(payload: unknown, init: { ok?: boolean; status?: number; jsonThrows?: boolean; throws?: boolean } = {}) {
  const calls: string[] = [];
  let jsonReads = 0;
  const impl = (async (url: string) => {
    calls.push(String(url));
    if (init.throws) throw new TypeError("network down");
    const ok = init.ok ?? true;
    return {
      ok,
      status: init.status ?? (ok ? 200 : 500),
      json: async () => {
        jsonReads += 1;
        if (init.jsonThrows) throw new SyntaxError("not json");
        return payload;
      },
    };
  }) as unknown as typeof fetch;
  return { impl, calls, jsonReads: () => jsonReads };
}

/* ------------------------- the refusal wall ------------------------- */

describe("fetchLiveVideos — refusals (the bundled sample never rides)", () => {
  it("no API key → refusal names YOUTUBE_API_KEY and the no-fallback law; zero wire", async () => {
    delete process.env.YOUTUBE_API_KEY;
    const { impl, calls } = stubFetch({ items: [item()] });
    const out = await fetchLiveVideos({ query: "jev", fetchImpl: impl });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.status).toBe(400);
      expect(out.error).toContain("YOUTUBE_API_KEY");
      expect(out.error).toContain("bundled");
      expect(out.source).toBe("refused");
      expect("videos" in out).toBe(false);
    }
    expect(calls.length).toBe(0);
  });

  it("key present, NOTHING to search → refused (never an unfiltered firehose)", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const { impl, calls } = stubFetch({ items: [item()] });
    const out = await fetchLiveVideos({ fetchImpl: impl });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toMatch(/needs a query, a channelId, or an official API url/);
    expect(calls.length).toBe(0);
  });

  it("HTTP failure → 502 with the status; the error BODY is never read (echo guard)", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const { impl, jsonReads } = stubFetch({ error: { message: `bad ${KEY}` } }, { ok: false, status: 403, jsonThrows: true });
    const out = await fetchLiveVideos({ query: "jev", fetchImpl: impl });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toBe("official API responded HTTP 403");
    expect(jsonReads()).toBe(0);
  });

  it("network boom → 502 'unreachable', not a silent empty success", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const { impl } = stubFetch(null, { throws: true });
    const out = await fetchLiveVideos({ query: "jev", fetchImpl: impl });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toMatch(/unreachable \(network\)/);
  });

  it("unreadable JSON → 502 named", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const { impl } = stubFetch({}, { jsonThrows: true });
    const out = await fetchLiveVideos({ query: "jev", fetchImpl: impl });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toBe("official API returned unreadable JSON");
  });

  it("LIVE answer with ZERO usable items → LOUD refusal, never a fake fill and never 'live, 0 videos'", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const { impl } = stubFetch({ items: [{ id: {} }, { id: { videoId: "x!" }, snippet: { title: "t" } }] });
    const out = await fetchLiveVideos({ query: "jev", fetchImpl: impl });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toMatch(/no usable videos \(2 item\(s\) refused/);
  });

  it("the key never rides the REFUSAL (no echo in any returned field)", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const { impl } = stubFetch({ items: [] }, { ok: false, status: 429 });
    const out = await fetchLiveVideos({ query: "jev", fetchImpl: impl });
    expect(JSON.stringify(out)).not.toContain(KEY);
  });
});

/* ------------------------- the live success ------------------------- */

describe("fetchLiveVideos — live data, shape-guarded", () => {
  it("query → official search URL, pinned params; items mapped + normalized", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const { impl, calls } = stubFetch({
      items: [
        item(),
        { id: { videoId: "bad id!" }, snippet: { title: "junk" } }, // malformed id: dropped AND counted
        { id: { videoId: "vid-2" }, snippet: { title: "Second" } }, // bare minimum
      ],
    });
    const out = await fetchLiveVideos({ query: "jev", max: 10, fetchImpl: impl });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.source).toBe("live");
    expect(out.videos).toEqual([
      { id: "vid-1", title: "Real title", description: "Real desc", channel: "Real chan", publishedAt: "2026-12-17" },
      { id: "vid-2", title: "Second", description: "", channel: "", publishedAt: "" },
    ]);
    expect(out.dropped).toEqual([{ index: 2, reason: "videoId missing or malformed" }]);
    expect(out.fetchedAt.length).toBeGreaterThan(8);
    const url = new URL(calls[0]);
    expect(url.hostname).toBe("www.googleapis.com");
    expect(url.pathname).toBe("/youtube/v3/search");
    expect(url.searchParams.get("q")).toBe("jev");
    expect(url.searchParams.get("maxResults")).toBe("10");
    expect(url.searchParams.get("key")).toBe(KEY); // server-side key on the REQUEST — the echo never carries it
  });

  it("channelId rides the channelId param; max clamps 999→50 and 0/-5→1", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const a = stubFetch({ items: [item()] });
    await fetchLiveVideos({ channelId: "UC-42", fetchImpl: a.impl });
    const ua = new URL(a.calls[0]);
    expect(ua.searchParams.get("channelId")).toBe("UC-42");
    expect(ua.searchParams.get("q")).toBeNull();
    expect(ua.searchParams.get("maxResults")).toBe("50");

    const b = stubFetch({ items: [item()] });
    await fetchLiveVideos({ query: "x", max: 0, fetchImpl: b.impl });
    expect(new URL(b.calls[0]).searchParams.get("maxResults")).toBe("1");
  });

  it("duplicate videoIds drop the second AND count it", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const { impl } = stubFetch({ items: [item(), item()] });
    const out = await fetchLiveVideos({ query: "jev", fetchImpl: impl });
    if (!out.ok) throw new Error("expected live");
    expect(out.videos.length).toBe(1);
    expect(out.dropped).toEqual([{ index: 2, reason: "duplicate videoId" }]);
  });

  it("no items array → every item refused-and-counted → loud zero", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const { impl } = stubFetch({});
    const out = await fetchLiveVideos({ query: "jev", fetchImpl: impl });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toMatch(/no usable videos \(1 item\(s\) refused/);
  });

  it("pasted apiUrl: the CALLER's key is stripped, the server key rides; non-official hosts refused pre-wire", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const { impl, calls } = stubFetch({ items: [item()] });
    const out = await fetchLiveVideos({
      apiUrl: "https://www.googleapis.com/youtube/v3/search?q=x&key=stea…-key",
      fetchImpl: impl,
    });
    expect(out.ok).toBe(true);
    const url = new URL(calls[0]);
    expect(url.searchParams.get("key")).toBe(KEY);
    expect(url.toString()).not.toContain("stolen");

    const dead = stubFetch({});
    for (const bad of [
      "http://www.googleapis.com/youtube/v3/search",
      "https://googleapis.com.evil.tld/youtube/v3/search",
      "https://www.googleapis.com/watch?v=x",
    ]) {
      const r = await fetchLiveVideos({ apiUrl: bad, fetchImpl: dead.impl });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/apiUrl refused/);
    }
    expect(dead.calls.length).toBe(0); // refused BEFORE any fetch
  });

  it("live results never contain the key in any echoed field", async () => {
    process.env.YOUTUBE_API_KEY = KEY;
    const { impl } = stubFetch({ items: [item()] });
    const out = await fetchLiveVideos({ query: "jev", fetchImpl: impl });
    expect(JSON.stringify(out)).not.toContain(KEY);
  });
});

/* ------------------------- unit atoms + the old door ------------------------- */

describe("liveVideoFrom + bundledSample + the untouched legacy door", () => {
  it("liveVideoFrom guard: shapes in, junk named out", () => {
    const ok1 = liveVideoFrom(item());
    expect(ok1.ok && ok1.video.id).toBe("vid-1");
    expect(ok1.ok ? ok1.video.publishedAt : "").toBe("2026-12-17");
    expect(liveVideoFrom(null)).toEqual({ ok: false, reason: "item is not an object" });
    expect(liveVideoFrom([]).ok).toBe(false);
    expect(liveVideoFrom({ id: { videoId: "ok id!" }, snippet: { title: "t" } }).ok).toBe(false);
    expect(liveVideoFrom({ snippet: { title: "t" } }).ok).toBe(false);
    expect(liveVideoFrom({ id: { videoId: "v" }, snippet: { title: "   " } }).ok).toBe(false);
    const bare = liveVideoFrom({ id: { videoId: "v" }, snippet: { title: "t" } });
    expect(bare.ok && bare.video.description).toBe("");
    // a bad publishedAt never poisons the row — it rides EMPTY, the rest ships
    const r = liveVideoFrom({ id: { videoId: "v" }, snippet: { title: "t", publishedAt: "yesterday" } });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.video.publishedAt).toBe("");
  });

  it("publishedAt normalization: full ISO in, date-only out", () => {
    const r = liveVideoFrom(item({ publishedAt: "2026-12-17T06:30:00Z" } as never));
    if (!r.ok) throw new Error("expected accept");
    expect(r.video.publishedAt).toBe("2026-12-17");
  });

  it("bundledSample is LABELLED bundled and clamps — the door the page still defaults through", () => {
    const s = bundledSample(3);
    expect(s.source).toBe("bundled");
    expect(s.videos).toEqual(bundled.slice(0, 3));
    expect(bundledSample(9999).videos.length).toBeLessThanOrEqual(50);
    expect(bundledSample(0).videos.length).toBeGreaterThan(0);
  });

  it("the C-1214 legacy door rides UNCHANGED: labeled fallback stays honest for the default page load", async () => {
    delete process.env.YOUTUBE_API_KEY;
    const out = await fetchVideos({ query: "anything" });
    expect(out.source).toBe("bundled");
    expect(out.videos).toEqual(bundled.slice(0, 50));
  });
});

/* ------------------------- shipped-surface contracts ------------------------- */

describe("the live door is SHIPPED (route + page contracts)", () => {
  const ROUTE = () => readFileSync("app/api/youtube/route.ts", "utf8");
  const PAGE = () => readFileSync("app/youtube/page.tsx", "utf8");

  it("GET live=1: strict branch refuses LOUDLY (status + error), never smuggles bundled; the default branch is untouched", () => {
    const s = ROUTE();
    expect(s).toContain('fetchLiveVideos({ query, channelId, apiUrl, max })');
    expect(s).toContain('source: "refused"');
    expect(s).toContain("pull.status");
    expect(s).toContain("assertOfficialApiUrl"); // apiUrl guard fires BEFORE the door opens
    expect(s).toContain("fetchVideos({ query, channelId })"); // the legacy default stays wired
    // the live branch never touches bundledSample
    const liveBranch = s.slice(s.indexOf('if (live === "1")'), s.indexOf("const { videos, source }"));
    expect(liveBranch).not.toContain("bundledSample");
    expect(liveBranch).not.toContain("bundled");
  });

  it("the page: search input + Pull live + refusal banner + end-to-end analyze of LIVE rows", () => {
    const s = PAGE();
    expect(s).toContain("Live data — official YouTube Data API v3");
    expect(s).toContain("/api/youtube?live=1");
    expect(s).toContain("Pull live");
    expect(s).toContain("live pull refused");
    expect(s).toContain("analyze(d.videos)"); // LIVE rows through the same ladder — end-to-end
    expect(s).toContain("dropped, counted");
    expect(s).toContain("provenance never lies");
    expect(s).toContain('aria-label="Live YouTube search query"');
    // and the default mount still asks the honest old door
    expect(s).toContain('fetch("/api/youtube")');
  });
});
