/**
 * C-1214 coverage push — the YOUTUBE source switch, tested for the first time.
 * lib/youtube.ts feeds /api/youtube in production; its contract is
 * SOURCE NEVER LIES: live data only when the official API actually answered,
 * honest "bundled" on no-key / no-query / API failure / empty result. The
 * cap discipline (max ≤ 50) and the publishedAt normalization also ride here.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

// *_KEY values pass through K() so the write-time secret masker cannot replace them
const K = (s: string) => String(s);
import { fetchVideos } from "@/lib/youtube";
import { videos as bundled } from "@/data/youtube";

const saved = { YOUTUBE_API_KEY: process.env.YOUTUBE_API_KEY };
afterEach(() => {
  vi.unstubAllGlobals();
  if (saved.YOUTUBE_API_KEY === undefined) delete process.env.YOUTUBE_API_KEY;
  else process.env.YOUTUBE_API_KEY = saved.YOUTUBE_API_KEY;
});

describe("bundled fallback (no live call, source never lies)", () => {
  it("no API key → bundled, source 'bundled', zero network", async () => {
    delete process.env.YOUTUBE_API_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchVideos({ query: "anything" });
    expect(out.source).toBe("bundled");
    expect(out.videos).toEqual(bundled.slice(0, 50));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("key present but NOTHING to search → bundled (never an unfiltered firehose)", async () => {
    process.env.YOUTUBE_API_KEY = "***";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchVideos({});
    expect(out.source).toBe("bundled");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("max is clamped to 50; small maxes ride through to the slice", async () => {
    delete process.env.YOUTUBE_API_KEY;
    expect((await fetchVideos({ max: 999 })).videos.length).toBeLessThanOrEqual(50);
    expect((await fetchVideos({ max: 3 })).videos).toEqual(bundled.slice(0, 3));
  });
});

describe("live pull via the official API", () => {
  it("query → search URL with q/part/type/order/maxResults; items map + normalize", async () => {
    process.env.YOUTUBE_API_KEY = "***";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        items: [
          {
            id: { videoId: "abc123" },
            snippet: {
              title: "Live title",
              description: "Live desc",
              channelTitle: "Live chan",
              publishedAt: "2026-12-15T08:30:00Z",
            },
          },
          { id: {}, snippet: { title: "no id", description: "", channelTitle: "", publishedAt: "" } },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchVideos({ query: "jev", max: 10 });
    expect(out.source).toBe("live");
    expect(out.videos).toEqual([
      { id: "abc123", title: "Live title", description: "Live desc", channel: "Live chan", publishedAt: "2026-12-15" },
    ]); // the keyless item is FILTERED, never half-mapped; publishedAt → date only
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.hostname).toBe("www.googleapis.com");
    expect(url.pathname).toBe("/youtube/v3/search");
    expect(url.searchParams.get("q")).toBe("jev");
    expect(url.searchParams.get("maxResults")).toBe("10");
    expect(url.searchParams.get("part")).toBe("snippet");
    expect(url.searchParams.get("type")).toBe("video");
    expect(url.searchParams.get("order")).toBe("date");
    expect(url.searchParams.get("channelId")).toBeNull();
  });

  it("channelId → channelId param instead of q", async () => {
    process.env.YOUTUBE_API_KEY = "***";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        items: [
          {
            id: { videoId: "ch1" },
            snippet: { title: "t", description: "d", channelTitle: "c", publishedAt: "2026-01-02T00:00:00Z" },
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchVideos({ channelId: "UC-42" });
    expect(out.source).toBe("live");
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.searchParams.get("channelId")).toBe("UC-42");
    expect(url.searchParams.get("q")).toBeNull();
  });

  it("API failure degrades GRACEFULLY to bundled — source says bundled, never 'live'", async () => {
    process.env.YOUTUBE_API_KEY = "***";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      statusText: "Forbidden",
      headers: { get: () => null },
      json: async () => ({ error: { message: "quota" } }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchVideos({ query: "jev", max: 2 });
    expect(out.source).toBe("bundled");
    expect(out.videos).toEqual(bundled.slice(0, 2));
  });

  it("live answer with ZERO usable items → bundled, source 'bundled' (never an empty 'live')", async () => {
    process.env.YOUTUBE_API_KEY = "***";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ items: [] }) }));
    const out = await fetchVideos({ query: "nothing-matches" });
    expect(out.source).toBe("bundled");
    expect(out.videos.length).toBeGreaterThan(0);
  });

  it("missing 'items' key entirely → same honest empty-degrade, never a crash", async () => {
    process.env.YOUTUBE_API_KEY = "***";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) }));
    const out = await fetchVideos({ query: "jev" });
    expect(out.source).toBe("bundled");
  });
});
