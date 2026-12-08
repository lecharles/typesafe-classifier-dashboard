"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_HIERARCHY_GATES,
  TAXONS,
  ROOT_ID,
  buildHierarchyCorpus,
  hierarchyExportRows,
  type DescendResult,
  type HierarchyGates,
} from "@/lib/hierarchy";
import { toCSV, toJSON, downloadFile } from "@/lib/export";

type SingleResponse = {
  text?: string;
  result?: DescendResult;
  gates?: HierarchyGates;
  error?: string;
};

type ItemReport = {
  id: string;
  state: string;
  result?: DescendResult;
  error?: string;
};

type BatchResponse = {
  items: ItemReport[];
  totals: {
    items: number;
    errors: number;
    deep: number;
    ambiguous: number;
    shallow: number;
    flips: number;
    compared: number;
    agrees: number;
    mismatches: number;
    stalls: number;
    calls: number;
    usage: { input_tokens: number; output_tokens: number };
    flipRate: number | null;
  };
  gates: HierarchyGates;
  model: string;
  provider: string;
  persisted?: { runId: string; savedAt: string } | null;
  persistError?: string | null;
  error?: string;
};

const VERDICT_BADGE: Record<string, string> = {
  deep: "good",
  ambiguous: "warn",
  shallow: "bad",
};

/* The shipped taxonomy, rendered straight from the tree data — the UI
   never twins what lib/hierarchy.ts declares. */
function TreeNode({ id, depth }: { id: string; depth: number }) {
  const t = TAXONS[id];
  const leaf = t.childIds.length === 0;
  return (
    <li>
      <span className={leaf ? "muted" : "mono"} style={{ fontSize: 12.5 }}>
        {leaf ? `◇ ${t.id}` : `▸ ${t.id}`}
        {!leaf && <span className="muted"> — ask: “{t.ask}”</span>}
      </span>
      {!leaf && (
        <ul style={{ listStyle: "none", paddingLeft: 14, margin: "2px 0" }}>
          {t.childIds.map((c) => (
            <TreeNode key={c} id={c} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

function PathChain({ path }: { path: string[] }) {
  return (
    <span className="mono" style={{ fontSize: 11.5 }}>
      {path.map((p, i) => (
        <span key={p}>
          {i > 0 && " › "}
          {TAXONS[p]?.key ?? p}
        </span>
      ))}
    </span>
  );
}

function ResultBlock({ result }: { result: DescendResult }) {
  return (
    <>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <span className={`badge ${VERDICT_BADGE[result.verdict]}`}>{result.verdict}</span>
        <span className="badge neutral">
          label: {result.label ?? "held"}
        </span>
        <span className="badge neutral">beam top</span>
        <PathChain path={result.beamTop.path} />
        <span className="muted mono" style={{ fontSize: 11 }}>
          joint {result.beamTop.prob.toFixed(4)} · gap {result.gap.toFixed(4)}
        </span>
        {result.flip && <span className="badge warn">beam flips greedy</span>}
        {result.mismatch && <span className="badge bad">choice ≠ argmax</span>}
        {result.greedy.stalled && <span className="badge bad">greedy stalled</span>}
      </div>
      <ul className="muted" style={{ fontSize: 12.5, margin: "8px 0 0", paddingLeft: 18 }}>
        {result.reasons.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
    </>
  );
}

const CORPUS = buildHierarchyCorpus();

export default function HierarchyPage() {
  const [text, setText] = useState(
    "Subject: You confirmed my refund 10 days ago but I still don't see it on my statement. When will it arrive?",
  );
  const [single, setSingle] = useState<SingleResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dev, setDev] = useState(false);

  const [gates, setGates] = useState<HierarchyGates>(DEFAULT_HIERARCHY_GATES);
  const [batch, setBatch] = useState<BatchResponse | null>(null);
  const [batchLimit, setBatchLimit] = useState<number | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [restored, setRestored] = useState<string | null>(null);
  const [raw, setRaw] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setDev(params.get("dev") === "1");
    // the SQLite restore: the experiment survives a restart
    fetch("/api/hierarchy-batch")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.run?.payload) {
          setBatch({ ...d.run.payload, persisted: { runId: d.run.runId, savedAt: d.run.savedAt } });
          setRestored(d.run.runId);
        }
      })
      .catch(() => {});
  }, []);

  async function runSingle() {
    setLoading(true);
    setError(null);
    const req: Record<string, unknown> = {
      text,
      width: gates.width,
      ambiguityGate: gates.ambiguityGate,
      ...(dev ? { dev: true } : {}),
    };
    try {
      const res = await fetch("/api/hierarchy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      const data: SingleResponse = await res.json();
      if (!res.ok) throw new Error(data.error || "hierarchy failed");
      setSingle(data);
      setRaw((prev) =>
        JSON.stringify(
          { ...(prev ? JSON.parse(prev) : {}), last: { request: req, response: data } },
          null,
          2,
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed");
      setSingle(null);
    } finally {
      setLoading(false);
    }
  }

  async function runBatch(limit: number | null) {
    setBatchLoading(true);
    setBatchError(null);
    setBatchLimit(limit);
    const req: Record<string, unknown> = {
      width: gates.width,
      ambiguityGate: gates.ambiguityGate,
      ...(limit === null ? { limit: null } : { limit }),
    };
    try {
      const res = await fetch("/api/hierarchy-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      const data: BatchResponse = await res.json();
      if (!res.ok) throw new Error(data.error || "hierarchy batch failed");
      setBatch(data);
      setRestored(null);
      setBatchLimit(data.totals.items);
      setRaw((prev) =>
        JSON.stringify(
          {
            ...(prev ? JSON.parse(prev) : {}),
            batch: { request: req, response: { ...data, items: `${data.items.length} emails` } },
          },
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

  function exportRows(fmt: "csv" | "json") {
    if (!batch) return;
    const rows = hierarchyExportRows(batch as never);
    if (fmt === "csv") downloadFile("hierarchy-beam.csv", toCSV(rows), "text/csv");
    else downloadFile("hierarchy-beam.json", toJSON(rows), "application/json");
  }

  const t = batch?.totals;

  return (
    <div>
      <h1>Hierarchical classifier — beam over Choice probs</h1>
      <p className="subtitle">
        C-1207 · the email taxonomy grown into a TREE; every node asks its own Jev
        Choice · CODE walks it twice — greedy follows the stated pick, beam follows
        the JOINT probability — and the disagreement (flip) is counted, never smoothed
        over · batch discipline 5 → 10 → All
      </p>

      {error && <div className="error-banner">{error}</div>}

      <div className="grid cols-2" style={{ gap: 16, alignItems: "start" }}>
        <div>
          <div className="card">
            <strong>The taxonomy</strong>
            <p className="muted" style={{ fontSize: 12, margin: "6px 0 10px" }}>
              rendered straight from <span className="mono">lib/hierarchy.ts</span> —
              leaves are where labels commit; internal nodes are the Choice questions.
            </p>
            <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
              <TreeNode id={ROOT_ID} depth={0} />
            </ul>
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              style={{ width: "100%", resize: "vertical" }}
            />
            <div className="row" style={{ gap: 12, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={runSingle} disabled={loading} className="primary">
                {loading ? "Descending…" : "Descend the tree"}
              </button>
              <label className="muted" style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
                beam width
                <input
                  type="range"
                  min={1}
                  max={6}
                  step={1}
                  value={gates.width}
                  onChange={(e) => setGates((g) => ({ ...g, width: Number(e.target.value) }))}
                />
                <strong className="mono">{gates.width}</strong>
              </label>
              <label className="muted" style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
                ambiguity gate
                <input
                  type="range"
                  min={0}
                  max={0.2}
                  step={0.01}
                  value={gates.ambiguityGate}
                  onChange={(e) => setGates((g) => ({ ...g, ambiguityGate: Number(e.target.value) }))}
                />
                <strong className="mono">{gates.ambiguityGate.toFixed(2)}</strong>
              </label>
            </div>
            {single?.result && (
              <div style={{ marginTop: 12 }}>
                <ResultBlock result={single.result} />
              </div>
            )}
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <div className="row between" style={{ marginBottom: 8 }}>
              <strong>Batch experiment · email corpus</strong>
              <span className="muted" style={{ fontSize: 12 }}>
                {CORPUS.length} emails · 5 → 10 → All
              </span>
            </div>
            <div className="row" style={{ gap: 8 }}>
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
                  <button onClick={() => exportRows("csv")}>Export CSV</button>
                  <button onClick={() => exportRows("json")}>Export JSON</button>
                </>
              )}
            </div>
            {restored && (
              <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                Restored from SQLite — run <span className="mono">{restored}</span>: the experiment
                survives a restart.
              </div>
            )}
            {batch?.persistError && (
              <div className="error-banner" style={{ marginTop: 8 }}>persistError: {batch.persistError}</div>
            )}
            {batchError && <div className="error-banner" style={{ marginTop: 10 }}>{batchError}</div>}
            {batch && t && (
              <>
                <div className="grid cols-4" style={{ marginTop: 12, gap: 10 }}>
                  <div className="stat-tile">
                    <div className="label">deep (committed)</div>
                    <div className="value">{t.deep}</div>
                  </div>
                  <div className="stat-tile">
                    <div className="label">ambiguous (held)</div>
                    <div className="value">{t.ambiguous}</div>
                  </div>
                  <div className="stat-tile">
                    <div className="label">beam flipped greedy</div>
                    <div className="value">
                      {t.flips}
                      <span className="muted" style={{ fontSize: 11 }}> / {t.compared} compared</span>
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      flip rate {t.flipRate === null ? "—" : `${(t.flipRate * 100).toFixed(1)}%`} ·{" "}
                      {t.agrees} agreed
                    </div>
                  </div>
                  <div className="stat-tile">
                    <div className="label">node questions</div>
                    <div className="value">{t.calls}</div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      {t.usage.input_tokens + t.usage.output_tokens} tokens · {t.stalls} stalled ·{" "}
                      {t.mismatches} choice≠argmax
                    </div>
                  </div>
                </div>
                <div className="row between" style={{ margin: "12px 0", fontSize: 13 }}>
                  <span>
                    <span className="badge good">{t.items} walked</span>{" "}
                    {t.shallow > 0 && <span className="badge bad">{t.shallow} shallow</span>}{" "}
                    {t.errors > 0 && <span className="badge bad">{t.errors} errors</span>}
                  </span>
                  <span className="muted mono" style={{ fontSize: 12 }}>
                    w{batch.gates.width} · gate {batch.gates.ambiguityGate.toFixed(2)} ·{" "}
                    {batch.provider} · {batch.model}
                  </span>
                </div>
                {batch.items.map((it) => (
                  <div key={it.id} style={{ marginBottom: 10, paddingBottom: 8, borderBottom: "1px solid rgba(154,164,184,.12)" }}>
                    <div className="row between">
                      <span className="mono" style={{ fontSize: 12 }}>
                        <strong>{it.id}</strong> {it.state.split("\n")[0].replace("Subject: ", "").slice(0, 44)}
                      </span>
                      {it.error ? (
                        <span className="badge bad">error</span>
                      ) : it.result ? (
                        <span className="row" style={{ gap: 6 }}>
                          <span className={`badge ${VERDICT_BADGE[it.result.verdict]}`}>{it.result.verdict}</span>
                          {it.result.flip && <span className="badge warn">flip</span>}
                          <span className="muted mono" style={{ fontSize: 11 }}>
                            {it.result.beamTop.prob.toFixed(3)} · {it.result.calls}q
                          </span>
                        </span>
                      ) : null}
                    </div>
                    {it.error && <div className="muted" style={{ fontSize: 12 }}>{it.error}</div>}
                    {it.result && (
                      <div className="row" style={{ gap: 14, marginTop: 4, flexWrap: "wrap" }}>
                        <span className="muted" style={{ fontSize: 11 }}>
                          beam <PathChain path={it.result.beamTop.path} />
                        </span>
                        <span className="muted" style={{ fontSize: 11 }}>
                          greedy{" "}
                          {it.result.greedy.stalled
                            ? `stalled@${it.result.greedy.stalledAt}`
                            : <PathChain path={it.result.greedy.path} />}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}
          </div>
        </div>

        <div className="card">
          <strong>Raw JSON</strong>
          <pre className="mono" style={{ marginTop: 10, maxHeight: 480, overflow: "auto" }}>
            {raw || "descend a text or run the ladder to see the wire"}
          </pre>
        </div>
      </div>
    </div>
  );
}
