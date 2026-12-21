import type { Metadata } from "next";
import Link from "next/link";
import { SKIP_LINK_TARGET } from "@/lib/a11y";
import VisitTracker from "@/components/VisitTracker";
import "./globals.css";

export const metadata: Metadata = {
  title: "TypeSafe Classifier Dashboard",
  description: "Structured classification (Choice / Score / Noul) via the Vercel AI Gateway",
};

const nav = [
  { href: "/playground", label: "Playground" },
  { href: "/emails", label: "Email triage" },
  { href: "/youtube", label: "YouTube analyzer" },
  { href: "/dispatch", label: "Tool dispatcher" },
  { href: "/router", label: "Model router" },
  { href: "/guardrails", label: "Guardrails" },
  { href: "/citations", label: "Citations" },
  { href: "/rerank", label: "Re-ranker" },
  { href: "/harness", label: "Harness" },
  { href: "/memory", label: "Memory" },
  { href: "/bs", label: "BS detector" },
  { href: "/extract", label: "Extraction" },
  { href: "/chat", label: "Chat filter" },
  { href: "/entities", label: "Entity dedup" },
  { href: "/upload", label: "Upload" },
  { href: "/calibration", label: "Calibration" },
  { href: "/cost", label: "Cost" },
  { href: "/hierarchy", label: "Hierarchy" },
  { href: "/skills", label: "Skills" },
  { href: "/iprompter", label: "Intelliprompter" },
  { href: "/analytics", label: "Analytics" },
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a href={`#${SKIP_LINK_TARGET}`} className="skip-link">
          Skip to content
        </a>
        <header className="topbar">
          <Link href="/" className="brand">◆ TypeSafe Classifier</Link>
          <nav aria-label="Primary">
            {nav.map((n) => (
              <Link key={n.href} href={n.href}>{n.label}</Link>
            ))}
          </nav>
        </header>
        <VisitTracker />
        <main id={SKIP_LINK_TARGET} className="container" tabIndex={-1}>{children}</main>
        {/* C-1217: the public front door. /landing is NOT a gallery lane —
            it is the page a first-time visitor reads before choosing one. */}
        <footer className="container" style={{ padding: "18px 0 28px", textAlign: "center" }}>
          <Link href="/landing" className="muted">New here? What this hub is — the public landing page</Link>
        </footer>
      </body>
    </html>
  );
}
