import { NextResponse } from "next/server";
import { fetchVideos } from "@/lib/youtube";
import { fetchLiveVideos } from "@/lib/youtube-live";
import { assertOfficialApiUrl } from "@/lib/upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/youtube — the dashboard's data door.
 *
 * default: fetchVideos (the C-1214-pinned contract) — bundled when no
 * key / no query / API down, and the SOURCE field tells the truth
 * ("bundled" when it's the sample, "live" when the API answered).
 *
 * live=1 (C-1216, end-to-end LIVE): the strict lane — the official
 * YouTube Data API v3 ONLY (https, exact-host allowlist, pinned
 * /youtube/v3/ path). No key, a dead wire, an error status, or zero
 * usable items each return { source: "refused", error } with the HTTP
 * status; the bundled sample NEVER rides this path — provenance never
 * lies. The page shows the refusal verbatim, so the dogfood can SEE
 * why the lane is empty instead of being fed a synthetic lie.
 *
 * live=1 also accepts apiUrl — guarded BEFORE any fetch is issued.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const query = searchParams.get("q") ?? undefined;
  const channelId = searchParams.get("channelId") ?? undefined;
  const live = searchParams.get("live");
  const maxRaw = Number(searchParams.get("max") ?? "");
  const max = Number.isFinite(maxRaw) && maxRaw > 0 ? Math.min(Math.trunc(maxRaw), 50) : undefined;

  if (live === "1") {
    const apiUrl = searchParams.get("apiUrl") ?? undefined;
    if (apiUrl && !assertOfficialApiUrl(apiUrl).ok) {
      return NextResponse.json(
        { source: "refused", error: "apiUrl refused: must be an official YouTube Data API v3 url (https, googleapis host, /youtube/v3/ path)" },
        { status: 400 },
      );
    }
    const pull = await fetchLiveVideos({ query, channelId, apiUrl, max });
    if (!pull.ok) {
      return NextResponse.json({ source: "refused", error: pull.error }, { status: pull.status });
    }
    return NextResponse.json({
      source: "live",
      videos: pull.videos,
      dropped: pull.dropped,
      fetchedAt: pull.fetchedAt,
      liveEnabled: Boolean(process.env.YOUTUBE_API_KEY),
    });
  }

  const { videos, source } = await fetchVideos({ query, channelId });
  return NextResponse.json({ videos, source, liveEnabled: Boolean(process.env.YOUTUBE_API_KEY) });
}
