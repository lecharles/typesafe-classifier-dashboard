"use client";

import { useEffect, useState } from "react";
import {
  BYOD_LANE_LABELS,
  BYOD_METRIC_KEYS,
  BYOD_VERDICTS,
  byodBadgeClass,
  byodExportRows,
  type ByodItem,
  type ByodLane,
  type ByodReport,
} from "@/lib/byod";
import type { UploadFormat } from "@/lib/upload";
import { ExportButtons } from "@/components/ExportButtons";

/**
 * C-1215 (12-15 row): the paste-in "bring your own data" card, mounted
 * on every gallery whose input honestly IS one blob of text (bs,
 * guardrails inbound, chat, extract). One card component, one shape —
 * the lane is a prop, so every gallery earns the SAME intake discipline:
 * parse in code, receipt balances, rung 5 → 10 → All, verdicts decided
 * by the lane's own ladder, finished runs persist and restore.
 */
export function BringYourOwn({ lane }: { lane: ByodLane }) {
  const [raw, setRaw] = useState("");
  const [format, setFormat] = useState<UploadFormat>("text");
  const [busy, setBusy] = useState<null | number | "all">(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ByodReport | null>(null);
  const [receipt, setReceipt] = useState<{ rows: number; kept: number; rejected: number; duplicates: number; blankSkipped: number; capDropped: number } | null>(null);
  const [persisted, setPersisted] = useState<{ runId: string } | null>(null);
  const [restoredAt, setRestoredAt] = useState<string | null>(null);

  const run = async (limit: number | null) => {
    setBusy(limit === null ? "all" : limit);
    setError(null);
    try {
      const res = await fetch("/api/byod", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lane, format, raw, limit, dev: false }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || `byod run failed (HTTP ${res.status})`);
        setReceipt(data.intake?.counts ?? null);
        return;
      }
      setReport(data);
      setReceipt(data.intake?.counts ?? null);
      setPersisted(data.persisted ?? null);
      setRestoredAt(null);
      if (data.persistError) setError(String(data.persistError));
    } catch (err) {
      setError(err instanceof Error ? err.message : "byod request failed");
    } finally {
      setBusy(null);
    }
  };

  // The store outlives the process: on load, show the last VALID run for
  // this lane's paste gate instead of an empty card.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/byod?lane=${lane}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled || !d?.run?.payload) return;
        setReport(d.run.payload as ByodReport);
        setRestoredAt(d.run.savedAt);
        setPersisted({ runId: d.run.runId });
      })
      .catch(() => {}); // a dead store never blanks the lane — same law as the pages
    return () => {
      cancelled = true;
    };
  }, [lane]);

  const items: ByodItem[] = report?.items ?? [];

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="row between" style={{ flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Bring your own data</h2>
        <span className="muted mono" style={{ fontSize: 12 }}>
          {BYOD_LANE_LABELS[report?.lane ?? lane]} · paste → intake receipt → the lane's own ladder
        </span>
      </div>
      <p className="muted" style={{ fontSize: 12.5, margin: "0 0 10px" }}>
        one blob of text per row (a blank line skips, a dupe drops AND counts, caps are visible);
        the structured lanes (pairs, claims, catalogues) refuse a paste at the wall — by name.
      </p>
      <textarea
        className="byod-paste"
        style={{ width: "100%", minHeight: 84, background: "var(--panel-2)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 10, padding: 10 }}
        placeholder={"paste rows — one item per line (or CSV/JSON)"}
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        aria-label={`Bring your own data for the ${BYOD_LANE_LABELS[lane]} lane`}
      />
      <div className="row" style={{ marginTop: 10, gap: 10, flexWrap: "wrap" }}>
        <label className="muted" style={{ fontSize: 12.5 }}>
          format{" "}
          <select value={format} onChange={(e) => setFormat(e.target.value as UploadFormat)}>
            <option value="text">text</option>
            <option value="csv">csv</option>
            <option value="json">json</option>
          </select>
        </label>
        <button className="ghost" onClick={() => run(5)} disabled={busy !== null || raw.trim() === ""}>
          {busy === 5 ? "Running 5…" : "Run batch 5"}
        </button>
        <button className="ghost" onClick={() => run(10)} disabled={busy !== null || raw.trim() === ""}>
          {busy === 10 ? "Running 10…" : "Run batch 10"}
        </button>
        <button className="ghost" onClick={() => run(null)} disabled={busy !== null || raw.trim() === ""}>
          {busy === "all" ? "Running all…" : "Run All"}
        </button>
        {report && <ExportButtons filename={`byod-${report.lane}-${report.totals.screened}`} rows={byodExportRows(report.lane, items)} />}
      </div>
      {error && <div className="error-banner" style={{ marginTop: 10 }}>{error}</div>}
      {receipt && (
        <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
          intake receipt — rows {receipt.rows} = kept {receipt.kept} + refused {receipt.rejected} + dupes{" "}
          {receipt.duplicates} + blanks {receipt.blankSkipped} + cap {receipt.capDropped}
          {receipt.rows === receipt.kept + receipt.rejected + receipt.duplicates + receipt.blankSkipped + receipt.capDropped ? " (balanced)" : " (IMBALANCED — report this)"}
        </p>
      )}
      {restoredAt && (
        <p className="muted" style={{ fontSize: 12.5 }}>
          <span className="badge neutral">Restored from SQLite</span> run{" "}
          <span className="mono">{persisted?.runId}</span> saved {restoredAt}
        </p>
      )}
      {items.length > 0 && (
        <table style={{ marginTop: 10 }}>
          <thead>
            <tr>
              <th>id</th>
              <th>label</th>
              <th>verdict</th>
              <th>why</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id}>
                <td className="mono" style={{ fontSize: 12 }}>{it.id}</td>
                <td style={{ maxWidth: 260 }} title={it.label}>
                  {it.label.slice(0, 42)}
                  {it.label.length > 42 ? "…" : ""}
                </td>
                <td>
                  {it.error ? (
                    <span className="badge bad">error</span>
                  ) : (
                    <span className={`badge ${byodBadgeClass(report!.lane, it.verdict)}`}>{it.verdict}</span>
                  )}
                </td>
                <td className="mono" style={{ fontSize: 11.5, color: "var(--muted)" }}>
                  {(it.error ? [it.error] : it.reasons ?? []).slice(0, 3).join(" · ")}
                  {it.metrics
                    ? ` · ${BYOD_METRIC_KEYS[report!.lane].map((k) => `${k} ${it.metrics![k]}`).join(" · ")}`
                    : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {report && (
        <div className="row" style={{ gap: 10, marginTop: 10, flexWrap: "wrap" }}>
          {BYOD_VERDICTS[report.lane].map((v) => (
            <span key={v} className="pill">
              {v} {report.totals.verdicts[v]}
            </span>
          ))}
          <span className="muted mono" style={{ fontSize: 12 }}>
            {report.totals.screened} screened · {report.totals.usage.input_tokens}↑ {report.totals.usage.output_tokens}↓ tok
            {report.totals.errors > 0 ? ` · ${report.totals.errors} errors counted, never dropped` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
