/**
 * C-1216 (12-16 row): LIVE YouTube data via the official API, end-to-end.
 *
 * The dashboard has always been able to CLASSIFY videos, and the
 * "source never lies" law (the bundled sample is labeled bundled) rode
 * fetchVideos. But LIVE data ended at the door: on any API failure the
 * page silently degraded to the synthetic sample. The provenance law
 * from 11-25 says the opposite: a lane that PROMISES real data must
 * REFUSE LOUDLY, never smuggle a sample in. This module is that law as
 * code — a strict LIVE pull for the youtube gallery:
 *
 *  - OFFICIAL API ONLY, IN CODE: https, exact host (www.googleapis.com /
 *    youtube.googleapis.com), path pinned under /youtube/v3/ — the same
 *    allowlist wall the upload lane ships (lib/upload.assertOfficialApiUrl),
 *    reused, not retwinned.
 *  - KEY OR REFUSAL: no YOUTUBE_API_KEY → refusal naming the variable and
 *    the law. NEVER a silent fallback to the bundled sample.
 *  - THE WIRE IS DATA, NOT DOGMA: every item is shape-guarded
 *    (videoId/title/description/channel/publishedAt → date) and junk
 *    items are dropped AND counted in the receipt, never half-believed.
 *  - FAILURE IS VISIBLE: HTTP ≠ 2xx, network boom, unreadable JSON —
 *    each returns { ok:false, error } with the status; the error never
 *    echoes the key.
 *  - LIVE ENDED-TO-END: the youtube page runs these exact videos through
 *    the same YOUTUBE_QUESTIONS ladder the bundled sample rides — the
 *    classification half was always real, this row makes the DATA half
 *    real and honest at the same time.
 */

import { videos as bundled, type Video } from "@/data/youtube";
import { assertOfficialApiUrl } from "@/lib/upload";

export type LiveItemDrop = { index: number; reason: string };

export type LivePull = {
  ok: true;
  source: "live";
  videos: Video[];
  /** items the API sent that the shape guard refused — counted, never silent */
  dropped: LiveItemDrop[];
  fetchedAt: string;
};

export type LiveRefusal = {
  ok: false;
  source: "refused";
  /** the bundled sample NEVER rides this shape's success path — but a
   *  deliberate opt-in can still SHOW it, clearly labeled below */
  error: string;
  status: 400 | 502;
};

export type LiveFetchOpts = {
  query?: string;
  channelId?: string;
  /** a pasted OFFICIAL API v3 url — guarded before anything hits the wire */
  apiUrl?: string;
  max?: number;
  fetchImpl?: typeof fetch;
};

const MAX_LIVE = 50;
const VIDEO_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/** Map one raw API-v3 search item through the shape guard. ok:false = refusal with a reason. */
export type LiveItemResult = { ok: true; video: Video } | { ok: false; reason: string };

export function liveVideoFrom(raw: unknown): LiveItemResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "item is not an object" };
  const rec = raw as Record<string, unknown>;
  const idWrap = rec.id as Record<string, unknown> | undefined;
  const vid = typeof idWrap?.videoId === "string" ? idWrap.videoId : "";
  if (!vid || !VIDEO_ID.test(vid)) return { ok: false, reason: "videoId missing or malformed" };
  const sn = rec.snippet as Record<string, unknown> | undefined;
  const title = typeof sn?.title === "string" ? sn.title.trim() : "";
  if (!title) return { ok: false, reason: "title missing or empty" };
  const description = typeof sn?.description === "string" ? sn.description.trim() : "";
  const channel = typeof sn?.channelTitle === "string" ? sn.channelTitle.trim() : "";
  const publishedAt = typeof sn?.publishedAt === "string" && ISO_DATE.test(sn.publishedAt)
    ? sn.publishedAt.slice(0, 10)
    : "";
  return { ok: true, video: { id: vid, title, description, channel, publishedAt } };
}

/**
 * The strict LIVE pull. Refusals carry no videos — the bundled sample is
 * never a fallback on this path (PROVENANCE NEVER LIES).
 */
export async function fetchLiveVideos(opts: LiveFetchOpts = {}): Promise<LivePull | LiveRefusal> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) {
    return {
      ok: false,
      source: "refused",
      error:
        "YOUTUBE_API_KEY is not set — the LIVE lane carries real data only and will not fall back to the bundled synthetic sample",
      status: 400,
    };
  }

  let url: URL;
  if (opts.apiUrl && opts.apiUrl.trim()) {
    const guard = assertOfficialApiUrl(opts.apiUrl.trim(), "youtube");
    if (!guard.ok) return { ok: false, source: "refused", error: `apiUrl refused: ${guard.reason}`, status: 400 };
    url = guard.url;
    url.searchParams.delete("key"); // a pasted key NEVER rides: server-side only
  } else {
    const q = opts.query?.trim();
    const ch = opts.channelId?.trim();
    if (!q && !ch) {
      return { ok: false, source: "refused", error: "a live pull needs a query, a channelId, or an official API url", status: 400 };
    }
    url = new URL("https://www.googleapis.com/youtube/v3/search");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("type", "video");
    url.searchParams.set("order", "date");
    if (q) url.searchParams.set("q", q);
    if (ch) url.searchParams.set("channelId", ch);
  }
  const max = Math.max(1, Math.min(opts.max ?? MAX_LIVE, MAX_LIVE));
  url.searchParams.set("maxResults", String(max));
  url.searchParams.set("key", key);

  const doFetch = opts.fetchImpl ?? globalThis.fetch;
  let res: Awaited<ReturnType<typeof doFetch>>;
  try {
    res = await doFetch(url.toString());
  } catch {
    return { ok: false, source: "refused", error: "official API unreachable (network)", status: 502 };
  }
  if (!res.ok) {
    // an error body can echo the request (keys ride query strings) — never read it
    return { ok: false, source: "refused", error: `official API responded HTTP ${res.status}`, status: 502 };
  }
  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    return { ok: false, source: "refused", error: "official API returned unreadable JSON", status: 502 };
  }

  const rawItems = (payload as { items?: unknown }).items;
  const videos: Video[] = [];
  const dropped: LiveItemDrop[] = [];
  const seen = new Set<string>();
  if (Array.isArray(rawItems)) {
    rawItems.forEach((it, i) => {
      const out = liveVideoFrom(it);
      if (!out.ok) {
        dropped.push({ index: i + 1, reason: out.reason });
        return;
      }
      const k = out.video.id.toLowerCase();
      if (seen.has(k)) {
        dropped.push({ index: i + 1, reason: "duplicate videoId" });
        return;
      }
      seen.add(k);
      videos.push(out.video);
    });
  } else {
    dropped.push({ index: 0, reason: "no items array in the response" });
  }

  if (videos.length === 0) {
    // an honest ZERO beats a fake fill: the lane says so, the page says so
    return {
      ok: false,
      source: "refused",
      error: `official API answered but carried no usable videos (${dropped.length} item(s) refused by the shape guard)`,
      status: 502,
    };
  }

  return { ok: true, source: "live", videos, dropped, fetchedAt: new Date().toISOString() };
}

/** The bundled sample, ONLY through a clearly-labeled non-live door (page default). */
export function bundledSample(max?: number): { videos: Video[]; source: "bundled" } {
  const n = Math.max(1, Math.min(max ?? MAX_LIVE, MAX_LIVE));
  return { videos: bundled.slice(0, n), source: "bundled" };
}
