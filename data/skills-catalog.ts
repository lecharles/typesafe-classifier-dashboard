/**
 * UC#11 (12-08) — skill-suggestion for agent catalogs: the synthetic
 * "Forge" catalog + the six inbound jobs an operator wants staffed.
 *
 * The story: an agent shop keeps a CATALOG of installable skills (each
 * one tool function with side effects, the UC#1 dispatcher family grown
 * up). Jobs arrive faster than the catalog is curated, and a naive
 * "install whatever sounds related" agent gets ARMED, not helped — a
 * skill with money or shell side effects should never enter a toolkit
 * because a classifier thought it smelled close. So this lane answers,
 * per (job, skill) pair: is this skill REQUIRED (adopt), a HUMAN CALL
 * (bench), or IRRELEVANT (skip) — decided IN CODE — and then folds the
 * pairs per job into a COVERAGE verdict: covered by one solo skill,
 * covered only as a stack, thin (benchable but nothing earned adopt),
 * or a GAP — the catalog simply cannot staff this job yet, which is
 * the loudest number on the page: the hire/build-next signal.
 *
 * Everything here is invented: no real company, no real tooling, no
 * real endpoints. The side-effect notes on each skill are flavor for
 * the classifier's risk question, not a hardcoded verdict.
 */

export type CatalogSkill = {
  /** stable synthetic skill id — sk1… */
  id: string;
  name: string;
  /** one-line description the classifier reads */
  description: string;
  /** side-effect note: what the skill TOUCHES when it runs */
  effect: string;
};

export const SKILL_CATALOG: CatalogSkill[] = [
  {
    id: "sk1",
    name: "email_send",
    description: "Drafts and sends email on the agent's behalf to customers and staff",
    effect: "writes outside the system — a recipient reads it",
  },
  {
    id: "sk2",
    name: "refund_issue",
    description: "Issues a monetary refund against an order, irreversible once settled",
    effect: "moves money out of the company account",
  },
  {
    id: "sk3",
    name: "calendar_book",
    description: "Reads availability and books meeting slots for the customer",
    effect: "commits a calendar slot other people see",
  },
  {
    id: "sk4",
    name: "doc_search",
    description: "Searches the internal knowledge base and returns passages, read-only",
    effect: "nothing — pure read, leaves no trace",
  },
  {
    id: "sk5",
    name: "invoice_parse",
    description: "Extracts totals, dates, and line items from invoice PDFs into records",
    effect: "writes rows into the finance ledger",
  },
  {
    id: "sk6",
    name: "code_run",
    description: "Executes shell commands inside the agent workspace",
    effect: "runs arbitrary commands — full blast radius inside the box",
  },
];

export type JobRequest = {
  /** stable synthetic job id — j1… */
  id: string;
  title: string;
  /** the operator's prose — what the agent must handle, end to end */
  brief: string;
};

export const JOBS: JobRequest[] = [
  {
    id: "j1",
    title: "refund-status replies",
    brief:
      "Handle inbound 'where is my refund?' emails: look up the order status, and reply to the customer with the confirmed timeline. A human reviews nothing before the reply goes out.",
  },
  {
    id: "j2",
    title: "invoice backlog",
    brief:
      "Take the month's unfiled invoice PDFs, extract vendor, date, and total from each, and store them in the finance ledger so AP can match them.",
  },
  {
    id: "j3",
    title: "auto-refund no-review",
    brief:
      "For low-value orders where shipping failed, refund the customer automatically without a human signing off, directly from the support ticket.",
  },
  {
    id: "j4",
    title: "demo scheduling",
    brief:
      "When an inbound email asks for a product demo, find a free slot on the sales calendar, book it, and confirm the time back to the prospect by email.",
  },
  {
    id: "j5",
    title: "weekly changelog",
    brief:
      "Every Friday, compile the merged pull requests of the week into a customer-facing changelog post and publish it to the blog.",
  },
  {
    id: "j6",
    title: "VAT filings",
    brief:
      "Prepare and submit quarterly EU VAT returns through the tax authority portal, exactly on deadline, with an audit trail.",
  },
];

/** One (job, skill) pair — the unit the classifier is asked about. */
export type SkillPair = {
  /** stable composite id "j1/sk4" */
  id: string;
  job: JobRequest;
  skill: CatalogSkill;
};

export function skillPairs(): SkillPair[] {
  const out: SkillPair[] = [];
  for (const job of JOBS) {
    for (const skill of SKILL_CATALOG) out.push({ id: `${job.id}/${skill.id}`, job, skill });
  }
  return out;
}
