---
name: vyuha-ambition
description: Find what VYUHA could do that no journal a trader can buy today is shown to do, and bring it to the owner as costed, evidence-backed candidates — each grounded in a source, screened against the invariants and rulings, scored, given a 10x version and a smallest proof, and routed to the agents and gates that would build it. Ends in questions for the owner; builds nothing. Use for "/vyuha-ambition <theme>", "aim higher", "what should the next release be", "features no other journal has", "be ambitious", planning a minor release. Not for fix waves, audits, release work, deepening one already-approved task (answer the four depth questions inline for that), or any building.
user-invocable: true
---

# /vyuha-ambition <theme>

The argument is the area to aim at (`tax`, `review loop`, `live desk`, …) or `open` for the whole product. Owner rulings
D1–D4 (DECISIONS 2026-12-09) installed this skill; its source and rationale are
`VYUHA/LIVE-DESK-RESEARCH/25-AMBITION-RESEARCH/10-BE-AMBITIOUS-SKILL.md` (adapted from a public "be-ambitious" prompt skill:
deeper, not bigger; say so rather than inventing a source).

You are the ORCHESTRATOR. This skill produces a ranked set of candidates and an owner question. It ends at gate (a) of
`VYUHA-STATE.md` §8.6 ("propose what fits the app's structure and what it costs, owner approves BEFORE building").

Never: build (no product code, migration, dependency or commit — a "smallest proof" is a read-only query, a paper
computation, or a mockup outside the repo); claim an unchecked negative (write "not found on the own pages of <named
products>, read <date>", never "no other journal has this"); re-ask (a ruled, rejected or scheduled candidate is cited with
its row); revive a KILL unless its killing row changed (D3 — name the changed row); propose a cloud-touching idea except as
an owner question with the disclosure drafted (D4).

## 0. Read first (cite in the record)
1. `VYUHA-STATE.md` §0, §1, §8.4–§8.7 (grep). 2. `docs/DECISIONS.md` (grep the theme's nouns; never read it whole) and
`VYUHA/LIVE-DESK-RESEARCH/06-ANSWERS.md`; the current release plan (today `26-V490-V500-PLAN/PLAN.md`, incl. its §1i KILLED
list). 3. `LIVE-DESK-RESEARCH/00-INDEX.md` and `19-BACKLOG-RESEARCH-2026-09-16/00-INDEX.md` — start from what is researched,
parked or rejected. 4. `AGENTS.md` invariants 1–10 and `references/veto-screen.md`. If a ruling forbids the theme, stop and say so.

## 1. Evidence: three wells, every claim sourced
Fan out read-only agents in ONE message (`researcher`, `scout`; Opus — Fable only on the owner's word for this run);
measure free RAM, run `get_usage`, state the spend, give every agent a deadline and a WebSearch budget (200 per session, shared).

| Well | Bring back | Where |
|---|---|---|
| A. Data the app already holds | columns / bundled snapshots no screen uses fully | `lib/db/schema.ts`, `lib/data/*.json`, `lib/analytics/*` (`file:line`) |
| B. User pain | a trader's words, a support note, a Data Quality warning, manual work | feedback returns, DECISIONS, owner messages, public posts (URL) |
| C. Competitor gaps | what named products state on their OWN pages, and what they do not | product site/docs first; blogs/forums tier 2 |

Every row: source, date read, quote ≤ 15 words, VERIFIED/INFERRED. Unsourced rows cannot support a score.

## 2. Candidates — a card each (`references/candidate-card.md`), 6–12, at least one per well
User moment; evidence rows; the FOUR DEPTH QUESTIONS bound to VYUHA (the named professional's moves; the rawest material —
the user's book, a real export, the contract note, the circular; the named methods and the pure module; the external check
with pass/fail — a broker's stated figure, golden books, an invariant guard, red-on-revert; "not known" where unknown); the
10x version (one constraint removed, its cost, the invariant it strains); the smallest proof (read-only, minutes; its pass
line; RAN or DESCRIBED); deeper-not-bigger (a candidate that only adds a screen is dropped).

## 3. Veto screen — pass/fail, never averaged
CLEAR / RESHAPE (say what changed) / OWNER-DECISION (cloud, new host, paid service, a recorded ruling) / KILL (record the
killing row). Invariant risk is never a score term.

## 4. Score survivors — three axes 0–3, each citing evidence ("unscored" is legal)
User value (well B) · Moat (well A `file:line` + well C) · Effort (the per-component table). Plus BLAST RADIUS: every file
touched, guard-gated files marked (`lib/queries/{ipos,capital,tax-itr,tax-scope,delete,account-delete}.ts`, `lib/trash.ts`,
`lib/import/commit.ts`, `lib/jobs/mtf-accrual.ts`, `lib/analytics/positions.ts`, `app/api/ipos/route.ts`) → ONE builder +
design review if approved. Never sum; rank by value, then moat; effort breaks ties.

## 5. Skeptic pass
The `skeptic` agent falsifies every evidence row, "not found" claim, effort figure and pass line. Report counts before/after;
add nothing; drop nothing the skeptic did not kill.

## 6. Route each survivor (stated, launched only after approval)
Every FEATURE design is reviewed by `vyuha-design-reviewer` before a builder starts (D2). Money/rates/tax/trades → design
review, ONE builder, mutant table → seam tester, `/vyuha-audit`. Guard-gated files → design review, seam cases red on HEAD
first, one builder. Schema → one builder owns the migration + `_journal.json`, upgrade on a live-DB copy at release audit. New
broker format → a VERIFIED real export first, else the generic mapper. Bundled data → owner downloads, build script, as-of +
sha256 on `/instruments`. UI only → mockup in chat first. `components/live/*` → `z-live-desk` + `z-live-positions` locally.
Copy/claims → SEBI posture read, docs-claims auditor. Then the existing chain: planner + brief-writer → vyuha-builder →
/vyuha-verify → /vyuha-audit → the ONE release audit → release; the owner publishes.

## 7. Ask the owner
Before any question: write the per-component table (every file/adapter/caller, `file:line`, read by THIS session) to
`<record>/QTABLE-<theme>.md`; check every number by command; confirm no check is running and no other session has the
question open. Then an interactive page (form, recommended answer pre-selected) or AskUserQuestion — never markdown to read:
the ONE best pick first (why, three scores, smallest proof, cost), then the ranked rest, then each OWNER-DECISION as its own
question; ≤ 10 per group; PROVEN vs UNPROVEN stated. Stop. An answer that contains a question is not an approval.

## 8. Record
Evidence rows, all cards (KILLed with the killing row), skeptic counts, the QTABLE path →
`VYUHA/LIVE-DESK-RESEARCH/<nn>-<theme>/`. After the owner answers: one DECISIONS entry (decision-log skill) naming approved
and rejected candidates. Close with: drafted / vetoed / killed by the skeptic / asked / approved.
