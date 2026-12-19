import Link from "next/link";
import { LANDING_LANES, LANDING_LAWS } from "@/lib/landing";

/**
 * C-1217 (12-17 row): the public landing page — the hub's front door.
 *
 * Fully static (a server component over plain data): a first-time
 * visitor gets the whole story with ZERO client JS and ZERO API calls.
 * Every lane named here is a lane that EXISTS — lib/__tests__/
 * landing.test.ts diffs LANDING_LANES against the real nav, same
 * contract discipline as the README.
 */
export default function LandingPage() {
  const n = LANDING_LANES.length;
  return (
    <div>
      <div className="card" style={{ marginBottom: 16, padding: 28 }}>
        <h1 style={{ marginTop: 0 }}>The Jev Expertise Hub</h1>
        <p className="subtitle" style={{ maxWidth: 760 }}>
          A dashboard where structured classification — Choice, Score, and Noul primitives — answers
          with confidence scores, and CODE makes every verdict. Not a prompt demo: {n} working
          lanes, each with a rule ladder, a balanced intake receipt, batch discipline (5 → 10 →
          All), CSV/JSON export, and a store that never trusts a payload.
        </p>
        <div className="row" style={{ gap: 10, marginTop: 14, flexWrap: "wrap" }}>
          <Link href="/" className="badge good" style={{ padding: "6px 14px" }}>
            Enter the gallery →
          </Link>
          <span className="pill">{n} classifier lanes</span>
          <span className="pill">{LANDING_LAWS.length} tested laws</span>
          <span className="pill">1 visible commit, every day</span>
        </div>
      </div>

      <h2 id="landing-lanes-heading">What&apos;s inside — {n} lanes, all decided in code</h2>
      <ul className="home-cards" aria-labelledby="landing-lanes-heading" style={{ listStyle: "none", padding: 0 }}>
        {LANDING_LANES.map((lane, i) => (
          <li key={lane.href}>
            <Link
              href={`/${lane.href}`}
              className="card"
              aria-label={`Lane ${i + 1}: ${lane.title} — open`}
            >
              <div className="num" aria-hidden="true">{`#${i + 1}`}</div>
              <h3 aria-hidden="true">{lane.title}</h3>
              <p className="muted" aria-hidden="true" style={{ margin: 0, fontSize: 14 }}>{lane.blurb}</p>
            </Link>
          </li>
        ))}
      </ul>

      <h2>The eight laws every lane rides</h2>
      <div className="grid cols-2" style={{ gap: 12 }}>
        {LANDING_LAWS.map((law) => (
          <div key={law.name} className="card" style={{ padding: 16 }}>
            <strong>{law.name}</strong>
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 13.5 }}>{law.line}</p>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3 style={{ marginTop: 0 }}>Honesty, up front</h3>
        <p className="muted" style={{ fontSize: 13.5, marginBottom: 0 }}>
          Demo corpora are synthetic and labeled as such. Live lanes pull from official APIs only —
          and when a key is missing or the wire is down they REFUSE loudly instead of dressing a
          sample up as real data: provenance never lies. Every number in this hub is recomputed
          from its own receipts; case studies are written around raw API responses saved to disk;
          the daily shipping record lives in docs/COMMIT-TRAIN-C.md.
        </p>
      </div>
    </div>
  );
}
