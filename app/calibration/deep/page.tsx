"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  BOLD_AT,
  CALIBRATION_DEEP_RUN_LANE,
  DRILL_PREVIEW,
  TIMID_BELOW,
  calibrationDeepExportRows,
  latestDriftDelta,
  type CalibrationDeepReport,
  type DriftRow,
} from "@/lib/calibration-deep";
import { CAL_GAP_WARN } from "@/lib/calibration";
import { ExportButtons } from "@/components/ExportButtons";
import { StatTile } from "@/components/charts/StatTile";

/**
 * C-1223 — the calibration DEEP-DIVE page (/calibration/deep).
 *
 * Where /calibration answers "how good is the calibration?" with the
 * ten-bin table, this page dissects WHAT THE TABLE IS MADE OF, entirely
 * over snapshots already persisted in SQLite — zero model calls, zero
 * spend:
 *
 *  1. THE IDENTITY — Brier = reliability − resolution + uncertainty
 *     + within − 2·cov (the bin-blind terms, completed IN CODE),
 *     recomputed from the focus run's own points, with the residual
 *     shipped and shown (the math is an equality; a nonzero residual
 *     would mean the report lied, and the store guard refuses that).
 *  2. SHARPNESS — a model that says 0.5 forever is "perfectly
 *     calibrated" and useless; the claim DISTRIBUTION is printed next
 *     to the accuracy table.
 *  3. THE BIN DRILL — which answers actually live in each bin (ids,
 *     capped at DRILL_PREVIEW with the remainder counted, never
 *     silently dropped).
 *  4. THE DRIFT — every valid calibration run on disk re-walked,
 *     oldest first, ECE + Brier per run, newest delta against the
 *     previous run.
 *
 * The empty store answers "nothing to dissect", never a fake table.
 */

type Wire = {
  report?: CalibrationDeepReport;
  persisted?: { runId: string; savedAt: string } | null;
  persistError?: string | null;
  calibrationCounts?: { total: number; readable: number };
  deepCounts?: { total: number; readable: number };
  error?: string;
};

const f4 = (x: number | null | undefined) => (x === null || x === undefined ? "n/a" : x.toFixed(4));

function Bar({ value, color }: { value: number; color: string }) {
  return (
    <div style={{ height: 10, background: "rgba(255,255,255,.05)", borderRadius: 4 }}>
      <div
        style={{
          height: 10,
          width: `${Math.max(0, Math.min(100, value * 100))}%`,
          background: color,
          borderRadius: 4,
        }}
      />
    </div>
  );
}

function DriftRowView({ r }: { r: DriftRow }) {
  return (
    <tr>
      <td className="mono">{r.savedAt}</td>
      <td className="mono">{r.runId}</td>
      <td>
        <span className={`badge ${r.source === "harness" ? "neutral" : "warn"}`}>{r.source}</span>
      </td>
      <td className="mono">{r.points.length}</td>
      <td className="mono">{f4(r.ece)}</td>
      <td className="mono">{f4(r.brier)}</td>
      <td className="mono">{f4(r.overallAccuracy)}</td>
    </tr>
  );
}

export default function CalibrationDeepPage() {
  const [wire, setWire] = useState<Wire | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [persisting, setPersisting] = useState(false);

  useEffect(() => {
    fetch("/api/calibration/deep")
      .then((r) => r.json())
      .then((d) => {
        if (d?.error) setErr(d.error);
        setWire(d);
      })
      .catch(() => setErr("deep-dive read failed"))
      .finally(() => setLoading(false));
  }, []);

  async function persist() {
    setPersisting(true);
    setErr(null);
    try {
      const d: Wire = await (await fetch("/api/calibration/deep", { method: "POST" })).json();
      if (d?.error) setErr(d.error);
      if (d?.persistError) setErr(`persist failed: ${d.persistError}`);
      setWire(d);
    } catch {
      setErr("deep-dive persist failed");
    } finally {
      setPersisting(false);
    }
  }

  const report = wire?.report ?? null;
  const focus = report?.focus ?? null;
  const dec = focus?.decomposition ?? null;
  const sharp = focus?.sharpness ?? null;
  const delta = report ? latestDriftDelta(report) : null;

  return (
    <div>
      <h1>Calibration deep dive — the anatomy of the numbers</h1>
      <p className="subtitle">
        The table says how calibrated the runs were; this page opens them up, <strong>in
        code</strong> and entirely over snapshots the SQLite store already holds —{" "}
        <strong>zero model calls, zero spend</strong>. The Brier score splits into reliability
        (claim error), resolution (separation you get credit for), uncertainty (the problem&apos;s
        own base-rate floor), and the two bin-blind terms the fixed 0.1-wide bins would otherwise
        hide — within-bin dispersion and conf–outcome coupling; sharpness reads how <em>bold</em>{" "}
        the claims were before any accuracy; the drill names which answers live in each bin; the
        drift re-walks every valid run on disk.
      </p>
      <div className="row" style={{ gap: 10, marginBottom: 16 }}>
        <Link href="/calibration">← back to the calibration table</Link>
        <span className="muted">·</span>
        <span className="mono muted" style={{ fontSize: 12 }}>
          store lane: {CALIBRATION_DEEP_RUN_LANE}
        </span>
      </div>

      {loading && <div className="card">reading the store…</div>}
      {err && <div className="error-banner" style={{ marginBottom: 16 }}>{err}</div>}

      {report && !loading && (
        <>
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="row between" style={{ flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
              <strong>The store right now</strong>
              <span className="row" style={{ gap: 8, alignItems: "center" }}>
                <span className="badge neutral">
                  calibration: {wire?.calibrationCounts?.readable ?? 0}/{wire?.calibrationCounts?.total ?? 0} readable
                </span>
                <span className="badge neutral">
                  deep reports: {wire?.deepCounts?.readable ?? 0}/{wire?.deepCounts?.total ?? 0} readable
                </span>
                {report.runsRefused > 0 && (
                  <span className="badge bad">{report.runsRefused} offered rows refused at the wall</span>
                )}
                <ExportButtons
                  filename={`calibration-deep-${report.runsWalked}`}
                  rows={calibrationDeepExportRows(report)}
                />
              </span>
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              {report.runsWalked} valid calibration run(s) re-walked · focus = the newest ·{" "}
              every number below is RECOMPUTED from the points, never read off a stored summary.
            </div>
            <div style={{ marginTop: 10, fontSize: 13 }}>
              <strong>Verdict:</strong> {report.verdict}
            </div>
            {report.drift.length > 0 && (
              <div className="row" style={{ gap: 10, marginTop: 12 }}>
                <button className="primary" onClick={persist} disabled={persisting}>
                  {persisting ? "Persisting…" : "Persist this dissection"}
                </button>
                {wire?.persisted && (
                  <span className="badge good">persisted · SQLite {wire.persisted.runId}</span>
                )}
              </div>
            )}
          </div>

          {focus ? (
            <>
              <div className="card" style={{ marginBottom: 16 }}>
                <strong>Focus run · {focus.runId}</strong>
                <div className="muted" style={{ fontSize: 12, margin: "4px 0 10px" }}>
                  saved <span className="mono">{focus.savedAt}</span> · {focus.points.length} graded
                  points · dissected with Murphy&apos;s exact identity
                </div>
                {dec ? (
                  <>
                    <div className="grid cols-2" style={{ gap: 10, marginBottom: 12 }}>
                      <StatTile label="Brier (lower is better)" value={f4(dec.brier)} />
                      <StatTile label="identity residual (must be 0)" value={dec.residual.toFixed(6)} />
                    </div>
                    <table>
                      <thead>
                        <tr>
                          <th>part</th>
                          <th>value</th>
                          <th>bar</th>
                          <th>reading</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td className="mono">reliability</td>
                          <td className="mono">{f4(dec.reliability)}</td>
                          <td style={{ minWidth: 140 }}>
                            <Bar value={Math.min(1, dec.reliability * 4)} color="#f87171" />
                          </td>
                          <td className="muted" style={{ fontSize: 12 }}>
                            claim error — bins whose accuracy misses their own stated confidence
                          </td>
                        </tr>
                        <tr>
                          <td className="mono">resolution</td>
                          <td className="mono">{f4(dec.resolution)}</td>
                          <td style={{ minWidth: 140 }}>
                            <Bar value={Math.min(1, dec.resolution * 4)} color="#5eead4" />
                          </td>
                          <td className="muted" style={{ fontSize: 12 }}>
                            separation — how far the bins land from the base rate. <strong>Subtracts</strong>
                            : telling outcomes apart is a credit.
                          </td>
                        </tr>
                        <tr>
                          <td className="mono">uncertainty</td>
                          <td className="mono">{f4(dec.uncertainty)}</td>
                          <td style={{ minWidth: 140 }}>
                            <Bar value={Math.min(1, dec.uncertainty * 4)} color="rgba(148,163,184,.6)" />
                          </td>
                          <td className="muted" style={{ fontSize: 12 }}>
                            the problem&apos;s own floor — no model escapes the base rate.
                          </td>
                        </tr>
                        <tr>
                          <td className="mono">within</td>
                          <td className="mono">{f4(dec.within)}</td>
                          <td style={{ minWidth: 140 }}>
                            <Bar value={Math.min(1, dec.within * 40)} color="#fbbf24" />
                          </td>
                          <td className="muted" style={{ fontSize: 12 }}>
                            dispersion INSIDE the bins — two different claims sharing one 0.1-wide
                            bin is error the bins cannot see.
                          </td>
                        </tr>
                        <tr>
                          <td className="mono">cov</td>
                          <td className="mono">{f4(dec.cov)}</td>
                          <td style={{ minWidth: 140 }}>
                            <Bar value={Math.min(1, Math.abs(dec.cov) * 40)} color="#a78bfa" />
                          </td>
                          <td className="muted" style={{ fontSize: 12 }}>
                            conf–outcome coupling inside the bins — where higher claims guessed
                            right it runs negative and credits the run.
                          </td>
                        </tr>
                      </tbody>
                    </table>
                    <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                      identity (completed for fixed-width bins): Brier = reliability − resolution
                      + uncertainty + within − 2·cov, exact up to float noise — the two bin-blind
                      terms are shipped, not hidden. The residual above is the proof, recomputed
                      at read time — a report whose parts do not sum fails the store guard and
                      cannot be written. ECE{" "}
                      {dec.table.ece ?? "n/a"} · accuracy {dec.table.overallAccuracy ?? "n/a"} —
                      the table&apos;s own numbers, re-derived from these same points.
                    </div>
                  </>
                ) : (
                  <div className="muted" style={{ fontSize: 12 }}>
                    zero graded points on the focus run — nothing to decompose.
                  </div>
                )}
              </div>

              <div className="grid cols-2" style={{ gap: 16, marginBottom: 16 }}>
                <div className="card">
                  <strong>Sharpness — how bold are the claims</strong>
                  {sharp ? (
                    <>
                      <div className="row" style={{ gap: 6, flexWrap: "wrap", margin: "8px 0" }}>
                        <span className="badge neutral">mean conf {f4(sharp.meanConf)}</span>
                        <span className="badge neutral">std {f4(sharp.stdConf)}</span>
                        <span className="badge neutral">
                          ≥{BOLD_AT} bold {f4(sharp.boldShare)}
                        </span>
                        <span className="badge neutral">
                          &lt;{TIMID_BELOW} timid {f4(sharp.timidShare)}
                        </span>
                      </div>
                      <div style={{ fontSize: 13 }}>
                        <strong>Verdict:</strong> {sharp.verdict}
                      </div>
                    </>
                  ) : (
                    <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                      no points — no claims to read.
                    </div>
                  )}
                </div>
                <div className="card">
                  <strong>Drift — newest vs previous run</strong>
                  {delta ? (
                    <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                      <span className="mono muted" style={{ fontSize: 12 }}>
                        {delta.fromRunId} → {delta.toRunId}
                      </span>
                      <span className={`badge ${delta.dEce !== null && delta.dEce > 0 ? "bad" : delta.dEce !== null && delta.dEce < 0 ? "good" : "neutral"}`}>
                        Δ ECE {delta.dEce === null ? "n/a" : `${delta.dEce > 0 ? "+" : ""}${f4(delta.dEce)}`}
                      </span>
                      <span className="badge neutral">
                        Δ Brier {delta.dBrier === null ? "n/a" : `${delta.dBrier > 0 ? "+" : ""}${f4(delta.dBrier)}`}
                      </span>
                    </div>
                  ) : (
                    <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                      {report.drift.length < 2
                        ? "drift needs at least two valid calibration runs on disk — the store answers honestly, not noisily"
                        : "no comparable drift"}
                    </div>
                  )}
                </div>
              </div>

              <div className="card" style={{ marginBottom: 16 }}>
                <strong>The bin drill — who lives where</strong>
                <div className="muted" style={{ fontSize: 12, margin: "4px 0 10px" }}>
                  ids sorted, capped at {DRILL_PREVIEW} per bin; the remainder rides the{" "}
                  <em>hidden</em> column — counted, never dropped. Bins with zero members say zero.
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>bin</th>
                      <th>n</th>
                      <th>ids</th>
                      <th>hidden</th>
                    </tr>
                  </thead>
                  <tbody>
                    {focus.drill.map((b) => (
                      <tr key={b.bin}>
                        <td className="mono">{b.range}</td>
                        <td className="mono">{b.n}</td>
                        <td className="mono" style={{ fontSize: 11 }}>
                          {b.n === 0 ? (
                            <span className="muted">—</span>
                          ) : (
                            b.ids.join(", ") || "—"
                          )}
                        </td>
                        <td className="mono">{b.hidden > 0 ? b.hidden : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="card" style={{ marginBottom: 16 }}>
              <strong>Nothing to dissect</strong>
              <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                the calibration lane holds no valid snapshot yet — run the ladder or the manual
                lane on <Link href="/calibration">/calibration</Link> first. The store answers
                zero, it never invents traffic.
              </div>
            </div>
          )}

          <div className="card">
            <strong>The drift ledger — every valid run, oldest first</strong>
            <table style={{ marginTop: 8 }}>
              <thead>
                <tr>
                  <th>saved</th>
                  <th>run</th>
                  <th>source</th>
                  <th>points</th>
                  <th>ECE</th>
                  <th>Brier</th>
                  <th>accuracy</th>
                </tr>
              </thead>
              <tbody>
                {report.drift.map((r) => (
                  <DriftRowView key={r.runId} r={r} />
                ))}
                {report.drift.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted">
                      no valid calibration rows on disk — nothing to walk
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
              per-row numbers are RECOMPUTED from each run&apos;s own points at read time — a
              stored summary is never trusted. ECE and accuracy use the same fixed ten bins as
              the table (gap warn at ±{CAL_GAP_WARN}); Brier is the graded-point mean squared
              error.
            </div>
          </div>
        </>
      )}
    </div>
  );
}
