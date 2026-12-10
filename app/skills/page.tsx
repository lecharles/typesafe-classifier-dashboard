"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_SKILL_GATES,
  JOBS,
  SKILL_CATALOG,
  SKILL_BADGE,
  buildSkillsCorpus,
  skillsExportRows,
  skillsJobExportRows,
  type JobRollup,
  type SkillGates,
  type SkillPairResult,
  type SkillVerdict,
} from "@/lib/skills";
import { toCSV, toJSON, downloadFile } from "@/lib/export";

type Suggestion = {
  skill: { id: string; name: string; description: string; effect: string };
  verdict: SkillVerdict;
  fit: number;
  risk: number;
  solo: number;
  confidence: number;
  reasons: string[];
};

type SingleResponse = {
  job?: { id: string; title: string; brief: string };
  suggestions?: Suggestion[];
  gates?: SkillGates;
  usage?: { input_tokens: number; output_tokens: number };
  model?: string;
  provider?: string;
  error?: string;
};

type ItemReport = {
  id: string;
  jobId: string;
  skillId: string;
  state: string;
  result?: SkillPairResult;
  error?: string;
};

type BatchResponse = {
  items: ItemReport[];
  totals: { skip: number; bench: number; adopt: number; errors: number; jobs: number; compared: number };
  jobs: JobRollup[];
  gates: SkillGates;
  model: string;
  provider: string;
  persisted?: { runId: string; savedAt: string } | null;
  persistError?: string | null;
  error?: string;
};

const COVERAGE_BADGE: Record<string, string> = {
  solo: "good",
  stack: "good",
  thin: "warn",
  gap: "bad",
  unknown: "neutral",
};

const skillName = (id: string) => SKILL_CATALOG.find((s) => s.id === id)?.name ?? id;
const jobTitle = (id: string) => JOBS.find((j) => j.id === id)?.title ?? id;

function SignalsRow({ r }: { r: SkillPairResult }) {
  return (
    <span className="row" style={{ gap: 8, flexWrap: "wrap" }}>
      <span className={`badge ${SKILL_BADGE[r.verdict]}`}>{r.verdict}</span>
      <span className="muted mono" style={{ fontSize: 11 }}>
        fit {r.fit.toFixed(1)} · risk {r.risk.toFixed(2)} · solo {r.solo.toFixed(2)} · conf {r.confidence.toFixed(2)}
      </span>
    </span>
  );
}

const CORPUS = buildSkillsCorpus();

export default function SkillsPage() {
  const [job, setJob] = useState(
    "Every night, pull the day's failed payment retries, and for each one email the customer a one-click fix link — no human touches it.",
  );
  const [single, setSingle] = useState<SingleResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [gates, setGates] = useState<SkillGates>(DEFAULT_SKILL_GATES);
  const [batch, setBatch] = useState<BatchResponse | null>(null);
  const [batchLimit, setBatchLimit] = useState<number | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [restored, setRestored] = useState<string | null>(null);
  const [raw, setRaw] = useState("");

  useEffect(() => {
    // the SQLite restore: the catalog run survives a restart
    fetch("/api/skills-batch")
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
      job,
      adoptAt: gates.adoptAt,
      skipAt: gates.skipAt,
      riskFloor: gates.riskFloor,
      lowConfBump: gates.lowConfBump,
      soloGate: gates.soloGate,
    };
    try {
      const res = await fetch("/api/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      const data: SingleResponse = await res.json();
      if (!res.ok) throw new Error(data.error || "skills failed");
      setSingle(data);
      setRaw((prev) =>
        JSON.stringify({ ...(prev ? JSON.parse(prev) : {}), last: { request: req, response: data } }, null, 2),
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
      adoptAt: gates.adoptAt,
      skipAt: gates.skipAt,
      riskFloor: gates.riskFloor,
      lowConfBump: gates.lowConfBump,
      soloGate: gates.soloGate,
      ...(limit === null ? { limit: null } : { limit }),
    };
    try {
      const res = await fetch("/api/skills-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      const data: BatchResponse = await res.json();
      if (!res.ok) throw new Error(data.error || "skills batch failed");
      setBatch(data);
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

  function exportRows(kind: "pairs" | "jobs", fmt: "csv" | "json") {
    if (!batch) return;
    const rows = kind === "pairs" ? skillsExportRows(batch as never) : skillsJobExportRows(batch as never);
    const file = kind === "pairs" ? "skills-pairs.csv" : "skills-jobs.csv";
    if (fmt === "csv") downloadFile(file, toCSV(rows), "text/csv");
    else downloadFile(file.replace(".csv", ".json"), toJSON(rows), "application/json");
  }

  const t = batch?.totals;
  const slider = (key: keyof SkillGates, min: number, max: number, step: number) => (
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

  return (
    <div>
      <h1>Skill suggester — agent catalogs, staffed in code</h1>
      <p className="subtitle">
        UC#11 · the job meets the catalog: fit (Score) + risk &amp; solo (Noul) decide
        adopt / bench / skip IN CODE — a risky skill never installs itself, uncertain
        never arms a toolkit, and the per-job fold answers the real question: can this
        catalog staff this job at all? · batch discipline 5 → 10 → All
      </p>

      {error && <div className="error-banner">{error}</div>}

      <div className="grid cols-2" style={{ gap: 16, alignItems: "start" }}>
        <div>
          <div className="card">
            <strong>The Forge catalog</strong>
            <p className="muted" style={{ fontSize: 12, margin: "6px 0 10px" }}>
              six declared skills, straight from <span className="mono">data/skills-catalog.ts</span> —
              the lane suggests against THIS catalog, never a payload&apos;s invention.
            </p>
            <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {SKILL_CATALOG.map((s) => (
                <li key={s.id} style={{ marginBottom: 6, fontSize: 12.5 }}>
                  <span className="mono">
                    <strong>{s.id}</strong> {s.name}
                  </span>{" "}
                  — {s.description} <span className="muted">({s.effect})</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <textarea
              value={job}
              onChange={(e) => setJob(e.target.value)}
              rows={4}
              style={{ width: "100%", resize: "vertical" }}
            />
            <div className="row" style={{ gap: 12, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={runSingle} disabled={loading} className="primary">
                {loading ? "Walking the catalog…" : "Suggest skills"}
              </button>
              {slider("adoptAt", 0, 4, 0.1)}
              {slider("skipAt", 0, 4, 0.1)}
            </div>
            <div className="row" style={{ gap: 12, marginTop: 8, alignItems: "center", flexWrap: "wrap" }}>
              {slider("riskFloor", 0, 1, 0.05)}
              {slider("lowConfBump", 0, 1, 0.05)}
              {slider("soloGate", 0, 1, 0.05)}
            </div>
            {single?.suggestions && (
              <div style={{ marginTop: 12 }}>
                {single.suggestions.map((s) => (
                  <div key={s.skill.id} style={{ marginBottom: 10, paddingBottom: 8, borderBottom: "1px solid rgba(154,164,184,.12)" }}>
                    <div className="row between">
                      <span className="mono" style={{ fontSize: 12 }}>
                        <strong>{s.skill.id}</strong> {s.skill.name}
                      </span>
                      <span className="row" style={{ gap: 6 }}>
                        <span className={`badge ${SKILL_BADGE[s.verdict]}`}>{s.verdict}</span>
                        <span className="muted mono" style={{ fontSize: 11 }}>
                          fit {s.fit.toFixed(1)} · risk {s.risk.toFixed(2)}
                        </span>
                      </span>
                    </div>
                    <ul className="muted" style={{ fontSize: 12, margin: "4px 0 0", paddingLeft: 18 }}>
                      {s.reasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                ))}
                <p className="muted" style={{ fontSize: 12 }}>
                  {single.usage ? `${single.usage.input_tokens + single.usage.output_tokens} tokens · ${single.model} (${single.provider})` : ""}
                </p>
              </div>
            )}
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <div className="row between" style={{ marginBottom: 8 }}>
              <strong>Batch experiment · jobs × catalog</strong>
              <span className="muted" style={{ fontSize: 12 }}>
                {CORPUS.length} pairs · 5 → 10 → All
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
                  <button onClick={() => exportRows("pairs", "csv")}>Pairs CSV</button>
                  <button onClick={() => exportRows("jobs", "csv")}>Jobs CSV</button>
                </>
              )}
            </div>
            {restored && (
              <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                Restored from SQLite — run <span className="mono">{restored}</span>: the catalog run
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
                    <div className="label">adopt (install)</div>
                    <div className="value">{t.adopt}</div>
                  </div>
                  <div className="stat-tile">
                    <div className="label">bench (human call)</div>
                    <div className="value">{t.bench}</div>
                  </div>
                  <div className="stat-tile">
                    <div className="label">skip (out of sight)</div>
                    <div className="value">{t.skip}</div>
                  </div>
                  <div className="stat-tile">
                    <div className="label">errors · compared</div>
                    <div className="value">
                      {t.errors}
                      <span className="muted" style={{ fontSize: 11 }}> / {t.compared}</span>
                    </div>
                  </div>
                </div>
                <div className="row between" style={{ margin: "12px 0", fontSize: 13 }}>
                  <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {batch.jobs.map((j) => (
                      <span key={j.jobId} className={`badge ${COVERAGE_BADGE[j.coverage]}`}>
                        {j.jobId} {j.coverage}
                        {j.soloSkill ? ` · ${skillName(j.soloSkill)}` : ""}
                      </span>
                    ))}
                  </span>
                  <span className="muted mono" style={{ fontSize: 12 }}>
                    adopt≥{batch.gates.adoptAt} · risk≥{batch.gates.riskFloor} · {batch.provider} · {batch.model}
                  </span>
                </div>
                {batch.items.map((it) => (
                  <div key={it.id} style={{ marginBottom: 8, paddingBottom: 6, borderBottom: "1px solid rgba(154,164,184,.12)" }}>
                    <div className="row between">
                      <span className="mono" style={{ fontSize: 12 }}>
                        <strong>{it.id}</strong>{" "}
                        <span className="muted">
                          {jobTitle(it.jobId)} × {skillName(it.skillId)}
                        </span>
                      </span>
                      {it.error ? (
                        <span className="badge bad">error</span>
                      ) : it.result ? (
                        <SignalsRow r={it.result} />
                      ) : null}
                    </div>
                    {it.error && <div className="muted" style={{ fontSize: 12 }}>{it.error}</div>}
                  </div>
                ))}
              </>
            )}
          </div>
        </div>

        <div className="card">
          <strong>Raw JSON</strong>
          <pre className="mono" style={{ marginTop: 10, maxHeight: 480, overflow: "auto" }}>
            {raw || "suggest a job or run the ladder to see the wire"}
          </pre>
        </div>
      </div>
    </div>
  );
}
