/**
 * C-1209 (12-09 row) — INTELLIPROMPTER PROTOTYPE: the corpus of live
 * sessions whose transcripts must TICK OFF a checklist. The 12-10 run
 * drafted this lane after shipping C-1208 and left it uncommitted in
 * the worktree (a near-dark draft); the 12-11 run finished and shipped
 * it — recovered, never destroyed, never backdated.
 *
 * The story: a support call, a negotiation, an incident bridge — a
 * meeting arrives as a STREAM, and somewhere there is a list of
 * questions that must be ANSWERED before the ticket closes. Humans
 * keep re-asking questions already on the record and let the ones
 * nobody answered slide. The Intelliprompter watches the transcript
 * grow and decides, per question, IN CODE: is it ticked, is it the
 * thing to ask next (probe), or is this transcript never going to
 * answer it (park).
 *
 * The transcripts are engineered so the tick-off MOVES as the feed
 * grows: answers land mid-stream (a question is silent at rung 5 and
 * ticked at rung 10), one session contradicts itself on the record
 * (the contradiction floor's wild case), one question is never
 * addressed at all (the park is an exclusion — it needs evidence too,
 * which is why it rides the code's ladder, not the model's vibes).
 *
 * Everything here is invented: no real people, companies, numbers, or
 * transcripts. The speaker tags are synthetic roles.
 */

export type IpTurn = {
  /** who talked — synthetic roles only */
  speaker: string;
  text: string;
};

export type IpQuestion = {
  /** stable synthetic question id — q1… within a session */
  id: string;
  /** the checklist line, as a human would write it */
  text: string;
};

export type IpSession = {
  /** stable synthetic session id — s1… */
  id: string;
  title: string;
  brief: string;
  /** the live transcript, oldest first */
  turns: IpTurn[];
  /** the checklist to tick off */
  questions: IpQuestion[];
};

export const IP_SESSIONS: IpSession[] = [
  {
    id: "s1",
    title: "Refund chase — support call",
    brief: "A customer calls about a refund that has not shown up yet.",
    questions: [
      { id: "q1", text: "What is the order number?" },
      { id: "q2", text: "When will the refunded money reach the account?" },
      { id: "q3", text: "Did the customer authorize storing the card on file?" },
    ],
    turns: [
      { speaker: "customer", text: "Hi, I was told my refund is coming and nothing has arrived." },
      { speaker: "agent", text: "Let me pull it up — that is order 88-4127, laptop return from the 2nd." },
      { speaker: "customer", text: "Yes, that's the one. Return marked delivered a week ago." },
      { speaker: "agent", text: "I see the return scanned in on the 3rd, so the refund window started then." },
      { speaker: "customer", text: "So why hasn't anything hit my account?" },
      { speaker: "agent", text: "Refunds post back on a five-to-seven business-day clock after intake." },
      { speaker: "agent", text: "That puts yours landing Monday the 15th, worst case Wednesday the 17th." },
      { speaker: "customer", text: "Okay. And do you still have my old card details from checkout?" },
      { speaker: "agent", text: "Only the last four, on the order itself. We don't store full cards after capture." },
      { speaker: "customer", text: "Fine. If it's not there Wednesday I'll call back." },
      { speaker: "agent", text: "Understood — I'll flag the order so the next agent sees this call." },
    ],
  },
  {
    id: "s2",
    title: "Vendor deal — weekly standup",
    brief: "Two founders and a lead negotiate the renewal terms with a supplier.",
    questions: [
      { id: "q1", text: "What annual price did the vendor commit to?" },
      { id: "q2", text: "When does the new delivery schedule start?" },
      { id: "q3", text: "Who signs on the vendor's side for the renewal?" },
    ],
    turns: [
      { speaker: "founder", text: "Where did the pricing talk land after their finance review?" },
      { speaker: "lead", text: "They came back at forty-one thousand a year, flat, no escalator." },
      { speaker: "founder", text: "That's under our ceiling. Lock it for twelve months." },
      { speaker: "lead", text: "Twelve-month term at forty-one thousand is agreed on the call." },
      { speaker: "cto", text: "Second question — when can they actually start shipping under the new term?" },
      { speaker: "lead", text: "They want a transition month. Ship starts March 4." },
      { speaker: "cto", text: "March fourth, that works against our inventory runway." },
      { speaker: "founder", text: "Good. Who's the signature on their paperwork this time?" },
      { speaker: "lead", text: "Last renewal was countersigned by their regional director." },
      { speaker: "founder", text: "Ask them to confirm who signs before we send it back." },
      { speaker: "lead", text: "Will do — I'll chase that in writing this week." },
      { speaker: "cto", text: "Also mark the March fourth date into the ops calendar." },
    ],
  },
  {
    id: "s3",
    title: "Incident bridge — checkout outage",
    brief: "An on-call bridge during a checkout outage; three boxes must tick.",
    questions: [
      { id: "q1", text: "Which services are actually down?" },
      { id: "q2", text: "What is the root cause?" },
      { id: "q3", text: "Who owns the postmortem follow-ups?" },
    ],
    turns: [
      { speaker: "ic", text: "Status check — what is down right now, concretely?" },
      { speaker: "oncall", text: "Checkout API is 500ing, the payment queue is backing up, search is fine." },
      { speaker: "ic", text: "So: checkout down, payments degraded, search healthy. Logged." },
      { speaker: "oncall", text: "We restarted two checkout pods; the 500s persist, it's not the pods." },
      { speaker: "dba", text: "Database looks sick — connection pool saturated around 09:12." },
      { speaker: "oncall", text: "That matches. Something is holding every write connection." },
      { speaker: "dba", text: "Found it — a stuck migration from last night never released its transaction." },
      { speaker: "ic", text: "Root cause candidate: yesterday's migration holding the write pool. Confirm?" },
      { speaker: "dba", text: "Confirmed. Killing the migration lock; pool should drain in ninety seconds." },
      { speaker: "oncall", text: "Checkout is recovering, error rate back under one percent." },
      { speaker: "ic", text: "Stable. Who's writing this up and owning the follow-ups after?" },
      { speaker: "ic", text: "Nobody has claimed the postmortem yet — I'll name an owner on the channel after." },
      { speaker: "oncall", text: "Sounds good, I'll drop the timeline in the doc." },
    ],
  },
  {
    id: "s4",
    title: "Sales call — pricing objection",
    brief: "A discovery call with a budget objection; note what the customer says about money.",
    questions: [
      { id: "q1", text: "What budget did the customer name for this line item?" },
      { id: "q2", text: "Which plan tier did they shortlist?" },
      { id: "q3", text: "When is their decision deadline?" },
    ],
    turns: [
      { speaker: "rep", text: "Before we go deeper — what does finance have penciled for this line?" },
      { speaker: "prospect", text: "We have forty thousand approved for it this quarter." },
      { speaker: "rep", text: "Good fit. Which tier are you two looking at?" },
      { speaker: "prospect", text: "The Scale tier, since we need the audit log either way." },
      { speaker: "manager", text: "Scale tier, yes — it's the one with the retention controls." },
      { speaker: "rep", text: "And when do you need a decision made by?" },
      { speaker: "prospect", text: "End of the month — procurement freezes on the thirtieth." },
      { speaker: "manager", text: "Actually heads up — finance walked that forty thousand back on Tuesday." },
      { speaker: "manager", text: "Real number is twenty-eight now, unless we push it to next quarter." },
      { speaker: "rep", text: "Noted — the approved figure moved to twenty-eight thousand." },
      { speaker: "prospect", text: "Right. Twenty-eight is the number until finance says otherwise." },
      { speaker: "manager", text: "Let's get the Scale tier pricing against twenty-eight by Friday." },
    ],
  },
];

export const IP_SESSION_IDS = IP_SESSIONS.map((s) => s.id);

/** All (session, question) pairs, session-major and checklist-ordered. */
export function ipPairs(): { session: IpSession; question: IpQuestion; key: string }[] {
  const out: { session: IpSession; question: IpQuestion; key: string }[] = [];
  for (const session of IP_SESSIONS) {
    for (const question of session.questions) {
      out.push({ session, question, key: `${session.id}/${question.id}` });
    }
  }
  return out;
}
