"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_IP_GATES,
  IP_BADGE,
  IP_SESSIONS,
  buildIpCorpus,
  ipExportRows,
  ipBoardExportRows,
  foldIpLedger,
  ipLedgerRows,
  ipLedgerExportRows,
  type IpGates,
  type IpBatchReport,
  type IpLedger,
  type IpVerdict,
} from "@/lib/iprompter";
import { toCSV, toJSON, downloadFile } from "@/lib/export";

type PairResult = {
  key: string;
  sessionId: string;
  questionId: string;
  prefix: number;
  result?: {
    verdict: IpVerdict;
    score: number;
    contradicted: number;
    confidence: number;
    reasons: string[];
    usage: { input_tokens: number; output_tokens: number };
  };
  error?: string;
};

type Board = IpBatchReport["boards"][number];

const questionText = (sid: string, qid: string) =>
  IP_SESSIONS.find((s) => s.id === sid)?.questions.find((q) => q.id === qid)?.text ?? `${sid}/${qid}`;
const sessionTitle = (id: string) => IP_SESSIONS.find((s) => s.id === id)?.title ?? id;

const CORPUS = buildIpCorpus();
const LEDGER_KEY = "ip-tickoff-ledger";

export default function IprompterPage() {
  const [gates, setGates] = useState<IpGates>(DEFAULT_IP_GATES);
  const [batch, setBatch] = useState<IpBatchReport | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchLimit, setBatchLimit] = useState<number | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [restored, setRestored] = useState<string | null>(null);
  const [ledger, setLedger] = useState<IpLedger>({});
  const [raw, setRaw] = useState("");

  useEffect(() => {
    // the SQLite restore: the tick-off run survives a restart
    fetch("/api/iprompter-batch")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.run?.payload) {
          setBatch({ ...d.run.payload, persisted: { runId: d.run.runId, savedAt: d.run.savedAt } });
          setRestored(d.run.runId);
        }
      })
      .catch(() => {});
    // the cross-rung ledger: WHEN each box closed rides localStorage
    try {
      const saved = localStorage.getItem(LEDGER_KEY);
      if (saved) setLedger(JSON.parse(saved));
    } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LEDGER_KEY, JSON.stringify(ledger));
    } catch {}
  }, [ledger]);

  async function runBatch(limit: number | null) {
    setBatchLoading(true);
    setBatchError(null);
    setBatchLimit(limit);
    const req: Record<string, unknown> = {
      tickAt: gates.tickAt,
      parkAt: gates.parkAt,
      contradictFloor: gates.contradictFloor,
      lowConfBump: gates.lowConfBump,
      ...(limit === null ? { limit: null } : { limit }),
    };
    try {
      const res = await fetch("/api/iprompter-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      const data: IpBatchReport & { error?: string } = await res.json();
      if (!res.ok) throw new Error(data.error || "iprompter batch failed");
      setBatch(data as IpBatchReport);
      setLedger((prev) => foldIpLedger(prev, data as IpBatchReport));
      setRestored(null);
      setBatchLimit(data.totals.compared + data.totals.errors);
      setRaw((prev) =>
        JSON.stringify(
          { ...(prev ? JSON.parse(prev) : {}), batch: { request: req, response: { ...data, items: `${data.items.length} pairs` } } },
          null,
          2,
        ),
      );
    } catch (e) {
      setBatchError(e instanceof Error ? e.message : "failed");
      setBatch(null);
    } finally {
      setBatchLoading(false);
    }
  }

  function exportRows(kind: "pairs" | "boards" | "ledger", fmt: "csv" | "json") {
    const rows =
      kind === "pairs" ? (batch ? ipExportRows(batch as never) : []) :
      kind === "boards" ? (batch ? ipBoardExportRows(batch as never) : []) :
      ipLedgerExportRows(ledger);
    const file = `iprompter-${kind}.csv`;
    if (fmt === "csv") downloadFile(file, toCSV(rows), "text/csv");
    else downloadFile(file.replace(".csv", ".json"), toJSON(rows), "application/json");
  }

  const t = batch?.totals;
  const slider = (key: keyof IpGates, min: number, max: number, step: number) => (
    <label className="muted" style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      {key}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={gates[key]}
        onChange={(e) => setGates((g) => ({ ...g, [key]: Number(e.target.value) }))}
      />
      <strong className="mono">{gates[key].toFixed(2)}</strong>
    </label>
  );

  const ledgerRows = ipLedgerRows(ledger);

  return (
    <div>
      <h1>Intelliprompter — tick the checklist off the transcript, in code</h1>
      <p className="subtitle">
        C-1209 · a live feed meets a checklist: answered (Score) + contradicted (Noul)
        decide tick / probe / park IN CODE — a contradicted record never closes on a
        score&apos;s word, uncertain never ticks a box, and the fold answers the real
        question: what do I ask NEXT? · the ladder 5 → 10 → All walks the feed ITSELF:
        rung 5 ticks against turns 1–5, All against the whole transcript · batch
        discipline 5 → 10 → All
      </p>

      {batchError && <div className="error-banner">{batchError}</div>}

      <div className="grid cols-2" style={{ gap: 16, alignItems: "start" }}>
        <div>
          <div className="card">
            <strong>The shipped sessions</strong>
            <p className="muted" style={{ fontSize: 12, margin: "6px 0 10px" }}>
              four synthetic live feeds, three checklist lines each —
              twelve pairs, straight from{" "}
              <span className="mono">data/iprompter-corpus.ts</span> — the lane ticks
              against THESE transcripts, never a payload&apos;s invention.
            </p>
            <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {IP_SESSIONS.map((s) => (
                <li key={s.id} style={{ marginBottom: 6, fontSize: 12.5 }}>
                  <span className="mono">
                    <strong>{s.id}</strong> {s.title}
                  </span>{" "}
                  — {s.turns.length} turns ·{" "}
                  <span className="muted">{s.questions.map((q) => q.text).join(" · ")}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <div className="row between" style={{ marginBottom: 8 }}>
              <strong>Batch tick-off · sessions × checklists</strong>
              <span className="muted" style={{ fontSize: 12 }}>
                {CORPUS.length} pairs · rungs walk the feed too
              </span>
            </div>
            <div className="row" style={{ gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              {slider("tickAt", 0, 4, 0.1)}
              {slider("parkAt", 0, 4, 0.1)}
            </div>
            <div className="row" style={{ gap: 12, marginTop: 8, alignItems: "center", flexWrap: "wrap" }}>
              {slider("contradictFloor", 0, 1, 0.05)}
              {slider("lowConfBump", 0, 1, 0.05)}
            </div>
            <div className="row" style={{ gap: 8, marginTop: 12 }}>
              <button onClick={() => runBatch(5)} disabled={batchLoading}>
                {batchLoading && batchLimit === 5 ? "Running 5…" : "Run batch 5"}
              </button>
              <button onClick={() => runBatch(10)} disabled={batchLoading}>
                {batchLoading && batchLimit === 10 ? "Running 10…" : "Expand to 10"}
              </button>
              <button onClick={() => runBatch(null)} disabled={batchLoading}>
                {batchLoading && batchLimit === null ? "Running all…" : "Run All"}
              </button>
              {batch && (
                <>
                  <button onClick={() => exportRows("pairs", "csv")}>Pairs CSV</button>
                  <button onClick={() => exportRows("boards", "csv")}>Boards CSV</button>
                </>
              )}
            </div>
            {restored && (
              <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                Restored from SQLite — run <span className="mono">{restored}</span>: the tick-off
                run survives a restart.
              </div>
            )}
            {batch && t && (
              <>
                <div className="grid cols-4" style={{ marginTop: 12, gap: 10 }}>
                  <div className="stat-tile">
                    <div className="label">tick (closed)</div>
                    <div className="value">{t.tick}</div>
                  </div>
                  <div className="stat-tile">
                    <div className="label">probe (ask next)</div>
                    <div className="value">{t.probe}</div>
                  </div>
                  <div className="stat-tile">
                    <div className="label">park (not this feed)</div>
                    <div className="value">{t.park}</div>
                  </div>
                  <div className="stat-tile">
                    <div className="label">errors · compared</div>
                    <div className="value">
                      {t.errors}
                      <span className="muted" style={{ fontSize: 11 }}> / {t.compared}</span>
                    </div>
                  </div>
                </div>
                {batch.boards.map((b: Board) => (
                  <div key={b.sessionId} className="card" style={{ marginTop: 12 }}>
                    <div className="row between">
                      <span className="mono" style={{ fontSize: 12 }}>
                        <strong>{b.sessionId}</strong>{" "}
                        <span className="muted">{sessionTitle(b.sessionId)}</span>
                      </span>
                      <span className="row" style={{ gap: 6 }}>
                        <span className={`badge ${b.closed ? "good" : "warn"}`}>
                          {b.closed ? "closed" : `${b.ticked.length}/${b.ticked.length + b.probe.length + b.park.length + b.errored.length}`}
                        </span>
                        <span className="muted mono" style={{ fontSize: 11 }}>
                          turns 1–{b.prefix}/{b.totalTurns}
                        </span>
                      </span>
                    </div>
                    {b.askNext.length > 0 && (
                      <p className="muted" style={{ fontSize: 12, margin: "6px 0" }}>
                        ask next: {b.askNext.map((q) => questionText(b.sessionId, q)).join(" → ")}
                      </p>
                    )}
                  </div>
                ))}
                {batch.items.map((it: PairResult) => (
                  <div key={it.key} style={{ marginBottom: 8, paddingBottom: 6, borderBottom: "1px solid rgba(154,164,184,.12)" }}>
                    <div className="row between">
                      <span className="mono" style={{ fontSize: 12 }}>
                        <strong>{it.key}</strong>{" "}
                        <span className="muted">
                          {questionText(it.sessionId, it.questionId)} · seen {it.prefix} turns
                        </span>
                      </span>
                      {it.error ? (
                        <span className="badge bad">error</span>
                      ) : it.result ? (
                        <span className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                          <span className={`badge ${IP_BADGE[it.result.verdict]}`}>{it.result.verdict}</span>
                          <span className="muted mono" style={{ fontSize: 11 }}>
                            ans {it.result.score.toFixed(1)} · contra {it.result.contradicted.toFixed(2)} · conf{" "}
                            {it.result.confidence.toFixed(2)}
                          </span>
                        </span>
                      ) : null}
                    </div>
                    {it.error && <div className="muted" style={{ fontSize: 12 }}>{it.error}</div>}
                  </div>
                ))}
              </>
            )}
          </div>
        </div>

        <div>
          <div className="card">
            <strong>Tick-off ledger — across rungs, in code</strong>
            <p className="muted" style={{ fontSize: 12, margin: "6px 0 10px" }}>
              every rung folds ONCE (re-runs never double-count); the ledger remembers WHEN
              each box closed and HOW OFTEN a contradiction reopened it.
            </p>
            <div className="row" style={{ gap: 8, marginBottom: 10 }}>
              <button onClick={() => exportRows("ledger", "csv")}>Ledger CSV</button>
              <button
                onClick={() => {
                  setLedger({});
                }}
              >
                Reset ledger
              </button>
            </div>
            {ledgerRows.length === 0 && (
              <p className="muted" style={{ fontSize: 12 }}>nothing folded yet — run the ladder.</p>
            )}
            {ledgerRows.map((e) => (
              <div key={e.key} style={{ marginBottom: 6, fontSize: 12.5 }}>
                <span className="row between">
                  <span className="mono">
                    <strong>{e.key}</strong>{" "}
                    <span className="muted">{questionText(e.sessionId, e.questionId)}</span>
                  </span>
                  <span className="row" style={{ gap: 6 }}>
                    <span className={`badge ${IP_BADGE[e.verdict]}`}>{e.verdict}</span>
                    <span className="muted mono" style={{ fontSize: 11 }}>
                      @ turn {e.atTurn} · {e.reopened > 0 ? `reopened ×${e.reopened}` : "clean"} · folded{" "}
                      {e.folds}×
                    </span>
                  </span>
                </span>
              </div>
            ))}
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <strong>Raw JSON</strong>
            <pre className="mono" style={{ marginTop: 10, maxHeight: 420, overflow: "auto" }}>
              {raw || "run the ladder to see the wire"}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
