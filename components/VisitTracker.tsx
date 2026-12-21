"use client";

import { useEffect } from "react";
import { ANALYTICS_LANES } from "@/lib/analytics";

/**
 * C-1218: the visit beacon. One document-level click listener, mounted
 * in the root layout — it turns a gallery/lane LINK CLICK into a POST
 * /api/analytics { lane }. The clock is the server's (the route always
 * stamps with its own now); this component sends nothing but the lane.
 *
 * Footprint law, stated and tested: the payload is ONLY a lane slug —
 * no text, no page content, no user identity, no cookies. A click on a
 * card that goes anywhere else (external links, in-page anchors,
 * nav-less one-off links outside the registry) is not recorded. The
 * same lane is debounced (3s) so a double-click is one visit.
 */

const DEBOUNCE_MS = 3000;
const LANES = new Set<string>(ANALYTICS_LANES);

export default function VisitTracker() {
  useEffect(() => {
    const last = new Map<string, number>();
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const a = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      let path: string;
      try {
        path = new URL(a.href, window.location.origin).pathname;
      } catch {
        return;
      }
      if (!path.startsWith("/")) return;
      const lane = path.slice(1);
      if (!LANES.has(lane)) return;
      const now = Date.now();
      const prev = last.get(lane) ?? 0;
      if (now - prev < DEBOUNCE_MS) return;
      last.set(lane, now);
      try {
        // fire-and-forget: analytics must NEVER block or break navigation
        void fetch("/api/analytics", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ lane }),
          keepalive: true,
        }).catch(() => {});
      } catch {
        // a dead beacon wall must not throw into the page's click path
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  return null; // the tracker renders nothing — it is wiring, not UI
}
