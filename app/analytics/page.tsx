"use client";

import { useEffect, useState } from "react";
import { ExportButtons } from "@/components/ExportButtons";
import { analyticsExportRows, type AnalyticsRollup } from "@/lib/analytics";

/**
 * C-1218 (12-18 row): USAGE ANALYTICS — which use-cases get clicked.
 *
 * The honest answer, rendered: totals ride the STORE's recomputation
 * (seen = kept + pruned + refused), the lane table is ranked IN CODE
 * (visits desc → lane asc), the day series is a fact of appended
 * order, and an empty store says SO — zero rows, no invented traffic.
 * Footprint: anonymous lane clicks only. No user ids, no cookies, no
 * third parties; the banner states it because the code honors it.
 */

type Snapshot = AnalyticsRollup & {
  persisted: { runId: string; savedAt: string } | null;
  store: { total: number; readable: number };
};

export default function AnalyticsPage() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

  function load() {
    setBusy(true);
    fetch("/api/analytics")
      .then((r) => r.json())
      .then((d) => {
        if (!d || d.ok !== true) throw new Error(d?.error || "analytics rollup refused");
        setSnap(d as Snapshot);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "analytics load failed"))
      .finally(() => setBusy(false));
  }

  useEffect(() => {
    load();
  }, []);

  const rows = snap ? analyticsExportRows(snap) : [];

  return (
    <div>
      <h1>Usage analytics</h1>
      <p className="subtitle">
        Which use-cases get clicked — counted IN CODE from the hub&apos;s own visit beacons,
        persisted behind the never-trusts-a-payload store guard. Anonymous lane clicks only:
        no user ids, no cookies, no third parties.
      </p>

      {error && <div className="error-banner">analytics refused: {error}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row between" style={{ flexWrap: "wrap", gap: 10 }}>
          <strong>Receipt</strong>
          <div className="row" style={{ gap: 8 }}>
            <button onClick={load} disabled={busy}>{busy ? "Reading…" : "Re-read store"}</button>
            {snap && rows.length > 0 && (
              <ExportButtons filename={`analytics-${snap.totals.kept}`} rows={rows} />
            )}
          </div>
        </div>
        {snap && (
          <div className="grid cols-4" style={{ marginTop: 10 }}>
            <div className="stat-tile">
              <div className="muted">seen (all submits)</div>
              <strong className="mono">{snap.totals.seen}</strong>
            </div>
            <div className="stat-tile">
              <div className="muted">kept visits</div>
              <strong className="mono">{snap.totals.kept}</strong>
            </div>
            <div className="stat-tile">
              <div className="muted">pruned-and-counted</div>
              <strong className="mono">{snap.totals.pruned}</strong>
            </div>
            <div className="stat-tile">
              <div className="muted">refused at the wall</div>
              <strong className="mono">{snap.totals.refused}</strong>
            </div>
          </div>
        )}
        {snap && snap.persisted && (
          <p className="muted" style={{ fontSize: 12.5, margin: "8px 0 0" }}>
            <span className="badge good">Restored from SQLite</span>{" "}
            run <span className="mono">{snap.persisted.runId}</span> · saved{" "}
            <span className="mono">{snap.persisted.savedAt}</span> · store rows{" "}
            <span className="mono">{snap.store.readable}/{snap.store.total}</span> readable
          </p>
        )}
        {snap && snap.totals.seen !== snap.totals.kept + snap.totals.pruned + snap.totals.refused && (
          <div className="error-banner">INTAKE IMBALANCED — the receipt does not balance; the rollup is untrustworthy by its own numbers</div>
        )}
      </div>

      {snap && snap.lanes.length === 0 && !busy && (
        <div className="card">
          <strong>Nothing counted yet.</strong>
          <p className="muted" style={{ fontSize: 13.5, marginBottom: 0 }}>
            The beacon records a lane when a visitor CLICKS it (home card or nav). Go click a
            gallery lane, then reload this page — the rollup reads the store, never a cache of
            vibes. Zero here is real zero; this lane never fabricates traffic to fill a table.
          </p>
        </div>
      )}

      {snap && snap.lanes.length > 0 && (
        <>
          <div className="card" style={{ marginBottom: 16 }}>
            <strong>Lanes, ranked in code</strong> <span className="muted">(visits desc → lane asc)</span>
            <table style={{ width: "100%", marginTop: 10, borderCollapse: "collapse" }}>
              <thead>
                <tr className="muted" style={{ textAlign: "left", fontSize: 12.5 }}>
                  <th>Lane</th>
                  <th>Visits</th>
                  <th>Share of kept</th>
                  <th>Days used</th>
                  <th>First</th>
                  <th>Last</th>
                </tr>
              </thead>
              <tbody>
                {snap.lanes.map((l) => (
                  <tr key={l.lane} style={{ borderTop: "1px solid rgba(128,128,128,.2)" }}>
                    <td><a href={`/${l.lane}`}>{l.lane}</a></td>
                    <td className="mono">{l.visits}</td>
                    <td style={{ minWidth: 160 }}>
                      <div className="row" style={{ gap: 8, alignItems: "center" }}>
                        <div className="progress" style={{ flex: 1 }}>
                          <div style={{ width: `${Math.round(l.share * 100)}%`, height: "100%", background: "currentColor", opacity: 0.6 }} />
                        </div>
                        <span className="mono" style={{ fontSize: 12 }}>{(l.share * 100).toFixed(1)}%</span>
                      </div>
                    </td>
                    <td className="mono">{l.days}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{l.firstAt}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{l.lastAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {snap.top && (
              <p style={{ fontSize: 13, margin: "10px 0 0" }}>
                Most-clicked lane: <span className="badge good">{snap.top.lane}</span>{" "}
                <span className="muted">{snap.top.visits} visits · {snap.totals.lanesVisited} distinct lanes clicked</span>
              </p>
            )}
          </div>

          <div className="card">
            <strong>By UTC day</strong> <span className="muted">(the store speaks ISO; the buckets are derived, never sent)</span>
            <table style={{ width: "100%", marginTop: 10, borderCollapse: "collapse" }}>
              <thead>
                <tr className="muted" style={{ textAlign: "left", fontSize: 12.5 }}>
                  <th>Day</th>
                  <th>Clicks</th>
                  <th>Distinct lanes</th>
                </tr>
              </thead>
              <tbody>
                {snap.days.map((d) => (
                  <tr key={d.day} style={{ borderTop: "1px solid rgba(128,128,128,.2)" }}>
                    <td className="mono">{d.day}</td>
                    <td className="mono">{d.visits}</td>
                    <td className="mono">{d.lanes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
