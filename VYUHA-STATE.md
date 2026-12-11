# VYUHA — PROJECT STATE

Flagship project. Read this file first in any new session; it is the map, not the territory.
Everything in §2 was verified against the repo and the live release on 2026-09-11, not recalled;
§0 below is a LATER reconciliation record (2026-12-10) and outranks §2.

**This file deliberately does not repeat `AGENTS.md` or `docs/DECISIONS.md`.** Those are
canonical and kept current; copying them here would create two truths that drift apart.
This file tells you *where the answer lives*, *what state the project is in*, and *what is
left to do*.

---

## §0 START HERE — reconciled 2026-12-10 07:06 IST (clock-read) by the forty-fourth session (the v4.9.0 NIGHT RUN: W0–W3 built and gated, the IN-06 data refresh, the ONE release audit and its fix wave; HEAD `ff26420`, pushed; the previous §0 block is archived byte-for-byte, sha256 `06c48c26764a1e2a8b82986a1c8c48a9508f3796af0f6cdba171c214cd1f86b5`) — **[SUPERSEDED: v4.9.0 is tagged `462dd39` and PUBLISHED (2026-12-10); read line 24's one-line state and the "PUBLISHED 2026-12-10" bullet below first; v5.0 is being built (the DECISIONS entries of 2026-12-11, session 45 night: v5.0 W1 part 1, part 2 and W2; then the morning entry: R2 designed + reviewed, W3a-0; then the owner rule "5 WHYS + blast radius + fix effect" for every recurring issue, with the macOS e2e analysis and the e2e failure evidence now kept; then session 46: the load-suite root cause and v5.0 W3a built — §0.4 item 31).] NEXT (as of 07:06): the OWNER's morning list (§0.4 item 30). The version bump, the tag and the desktop build are HIS (owner, 2026-12-09 night: "Stop before the bump and tag"); TX-19's legal read of the CA packet BLOCKS shipping that packet; branch `v490-web` (df52bd8, B-WEB website copy) is pushed and NOT merged — **CORRECTED 2026-12-10: merging it deploys NOTHING anyone can see.** vyuhalens.com (apex and www) has been the owner's payment STORE on Cloudflare since 2026-11-19 (repo `T:/Thejesh/CODEX/MY-PAYMENT GATEWAY`); the GitHub Pages site behind `.github/workflows/pages.yml` is unreachable, and `docs/sales/landing-page.html` is now only source text for the store's `/products/vyuha` page (DECISIONS "2026-12-10 — vyuhalens.com is the store"). After his calls: the `release` skill from the bump (DECISIONS 2026-12-10 "v4.9.0 night run (session 44)").** v4.9.0 is BUILT, gated, audited and fixed on `main` and was NOT bumped by session 44 (**session 45 bumped it to 4.9.0 on the owner's "finish release ritual from your side" — see the 2026-12-10 "session 45, release" DECISIONS entry; the tag and release build follow it**). Commits, in order: `072ca56` W0 (infra, calendar, security, tax, labels + seam pass) → merges `e120243` / `24cdbf2` / `9bc13fe` (B-DESIGN, B-START, B-SNAP) → `e9e2b58` CI fix after the merges → `e2fb601` W1 + W2.0 (migrations 0083–0088) → `6cb9d99` entitlement one-read (load suite) → `69626dc` W2 (+ W3 FE-12) → `801dbdf` First read hydration fix → `d12f167` W3 + index map → `0b020a5` data refresh (ISIN map, stock universe, ETF list) → `ff26420` the release-audit fix wave (3 CRITICAL money fixes + 38 more). The audit: 66 distinct → 62 survive / 3 killed / 1 owner; the scoped re-check 34 fixed / 4 partly / 3 deferred (+ K3 and the UA-F3 regression fixed by the session after it). The previous session header (the pre-wave, 2026-12-09) is in the archive.

**Read order, every session, in this order and no other:**

1. **This §0.** It is the first thing read and the current-state record: *if another STATE section, the archive, a research file or memory disagrees with §0, §0 wins and the other document is the bug — fix it in the same turn.* The one order of precedence (owner, 2026-12-10, "Rulings outrank code"; the same words are in `CLAUDE.md`): **the owner's recorded rulings (`docs/DECISIONS.md`) outrank everything; then `AGENTS.md`; then this file; the code wins over `AGENTS.md` and this file, and where the code disagrees with a RULING the code is the defect — report it, don't follow it.** **Memory is not authoritative; it forks by cwd** and rots; it carries pointers and durable traps only.
2. **v4.9.0:** the night's log `VYUHA/LIVE-DESK-RESEARCH/26-V490-V500-PLAN/SESSION-44-SCRATCHPAD.md` (the owner's words at its top), the audit `26-V490-V500-PLAN/AUDIT/` (`skeptic.md`, `recheck.md`, `FIX-REPORTS.md`, `DESIGN-REVIEW-FIX.md`), the build reports `26-V490-V500-PLAN/W0-BUILD-REPORTS/` … `W3-BUILD-REPORTS/`, and `PLAN.md` (v5.0.0 is its second half). The v4.8.0 build record: `VYUHA/LIVE-DESK-RESEARCH/24-V480-BUILD/00-SPEC-PLAN.md` (rulings S1–S7) and `24-V480-BUILD/SESSION-LOG.md`. `docs/LEDGER.md` is the tagged record. Research is OUTSIDE the repo — cite it as `VYUHA/LIVE-DESK-RESEARCH/…` (LEDGER L-4).
3. Re-derive before asserting: `git log --oneline -3` · `git tag --sort=-creatordate | head -1` (**v4.9.0** = `462dd39`, published 2026-12-10) · `package.json` `"version"` (**4.9.0** since session 45) · `gh run list --limit 3` (a plain list, never `--commit`) · `gh release list --limit 3` (**v4.9.0 Latest**, published 2026-12-10) · `gh release view revocations --json isPrerelease` (**true**) · the RAW vitest line (§0.3 V2) · `npm run drift:close-out` (0 FAIL before `/clear`; a FAIL is fixed in the DOC, never in the check).
4. `AGENTS.md` before any code change (precedence: item 1 — rulings, then AGENTS.md, then this file; the code wins over the two docs, never over a ruling). Owner rulings: `docs/DECISIONS.md` newest entries at the END (grep `^## 2026-12-` — the three 2026-12-09 entries: the 51 answers, the two-release plan, the v4.9.0 pre-wave — and the 2026-12-10 night-run close-out, then the 2026-12-10 session-45 entries (vyuhalens.com is the store; v5.0 research; release; v5.0 after the tag; the v5.0 plan; W0), then 2026-12-11 (session 45, night) v5.0 W1 part 1, then v5.0 W1 part 2, then v5.0 W2, then (session 45, morning) v5.0 R2 + W3a-0, then the owner's R2 answers, then the owner rule "5 WHYS", then (session 46) the load-suite root cause and v5.0 W3a; then `^## 2026-11-`; never read it whole — the six 2026-11-19 entries: a check-in, CI macos-15, row 25, row 23, row 24, the release mechanics; then the 2026-11-20 close-out, the ambition research, A2, PUBLISHED, and 2026-11-21 "audit before the account switch") — binding, never re-ask one. The release procedure is the `release` skill; a session STOPS after `release:verify --deep` and the owner publishes (DECISIONS 2026-09-23).
5. §3 of this file for where any other answer lives. Every earlier §0 block is in `VYUHA-STATE-ARCHIVE.md`, byte-for-byte (the newest: the pre-wave block of 2026-12-09, archived 2026-12-10, sha256 `06c48c26764a1e2a8b82986a1c8c48a9508f3796af0f6cdba171c214cd1f86b5`).

**The one-line state (2026-12-10, the forty-fourth session; HEAD `ff26420` then — session 45 moved it: tag `v4.9.0` = `462dd39`, records after it, read `git log --oneline -3`; newest migration **0088**):** published = **v4.9.0** (the owner, 2026-12-10 — `331479e`; v4.8.0 was the one he updated his own machine to the night of 2026-12-09/10). **Gate after v5.0 W3a (session 46, 2026-12-11): 680 files / 14921 passed / 35 skipped** — the raw line `Tests 14921 passed | 1 expected fail | 35 skipped (14957)` (W3a: +control-plane, +entitlement-web, +kek-oci-vault, +server-tick, +scheduler-desktop, +deploy-oracle, +secret-scan, +broker-rows-web, +seams-v50-w3a; `npm run test:load` 16 files / 43 passed — +1 measurement-method case, DECISIONS: the 2026-12-11 (session 46) root-cause entry on the load suite's single-shot growth-ratio guards). **Gate after v5.0 W3a-0 (session 45, 2026-12-11): 671 files / 14728 passed / 35 skipped** — the raw line `Tests 14728 passed | 1 expected fail | 35 skipped (14764)` (W3a-0: +broker-web-refusal; W2 was 670 / 14717 | 1 | 35 (14753)): W2 flipped all 30 `[RECORDED-W2]` leak cases, so the ONE expected fail is D4 again (+secrets-port, +seams-v50-w2). Before it: W1 part 2 668 / 14615 | 31 expected fail; W1 part 1 667 / 14591: the D4 expected fail plus the 30 `[RECORDED-W2]` leak cases (`tests/tenant-leak-{state,data,secrets}.test.ts`) that W2 flips (+storage-port, +tenant-leak ×4, +tenant-oracle-web). Before it, the gate after v5.0 W0 (2026-12-10) was 661 files / 14509 passed / 35 skipped (after v5.0 W0, session 45: +tenant-module-state, +tenant-route-registry; the Intel timing fix changed no count; at the v4.9.0 tag it was 659 / 14494 — session 45: +ca-packet-gate, +no-streak-figures, +1 ticket-note case) — the raw vitest line `Tests 14509 passed | 1 expected fail | 35 skipped (14545)` is what CI must print (the last full GREEN local run was 14483 of 14519, one test before the final tree; three later local runs only timed out under machine load — DECISIONS, "The local gate at the end") (on `ff26420` it was 655 files / 14,416), the expected fail being `tests/pair-legs-fifo-head.test.ts` (the D4 deferral); typecheck 0; lint 0 errors; `npm run test:load` 16 files / 42 passed. Playwright **205 flows / 43 specs** (44 spec files on disk since v5.0 W1: `z-tenant-context` runs only under `playwright.tenant.config.ts`, 8 flows): 205/205 at the W0, W1, W2, W3 gates and at `ff26420` (10.1 m, `PROBE-END console-audit (0 message(s))`); offline `next build` EXIT 0 at W0–W3 and at `ff26420`. CI: `6cb9d99` 48410332572 SUCCESS; `9bc13fe` was RED on three merge-caused tests (fixed in `e9e2b58`); `69626dc` and `801dbdf` cancelled (superseded); `d12f167` 48429897132 SUCCESS; `0b020a5` 48435901770 SUCCESS; `ff26420` 48446492392 IN PROGRESS at 07:06 IST (clock-read) — read `gh run list --limit 5` first. Upgrade lens on a backup-API copy of the installed v4.8.0 journal: 0082–0088 applied, integrity ok, 1,347 trades kept, second run +0.

- **NARROWED 2026-12-10 (session 45, owner verbatim): "That statement (never to touch that zone) is not a rule that is to make payment gateway website sensitive data unaffected , do it when it is best point of time and update me i will approve and sign in when you want".** The rule below protects the store's payment data; a session MAY add the `app.vyuhalens.com` record at the right time, with his approval and his sign-in, never touching the store's own records.
- **WEBSITE, corrected 2026-12-10 evening (DECISIONS "2026-12-10 — vyuhalens.com is the store"):** the public site is the STORE, not this repo's Pages build. Never touch DNS or Cloudflare for vyuhalens.com from a VYUHA session — the store takes live Razorpay payments there (website approval and both webhooks are tied to the apex). A website change for VYUHA = edit the source text here, then send it to the store's session; it is published only by the store. `v490-web`'s content was sent there on 2026-12-10. DONE 2026-12-10 on the owner's word ("Do these two now"): the `pages` workflow is disabled on GitHub (`disabled_manually`; the file is unchanged) and the Pages custom domain is removed. The Pages site itself was UNPUBLISHED the same day on the owner's "Yes, unpublish it" (session 45: `DELETE …/pages` 204; the github.io address answers 404; the store answered 200 after it); the share card now names `vyuhalens.com/products/vyuha`. v5.0 direction (owner, same day): VYUHA moves to a web application in v5.0 — it gets a SUBDOMAIN (e.g. `app.vyuhalens.com`), never the apex. The store pins the same licence public key (unchanged since v4.7.0, checked); its revocation records are NOT linked to VYUHA's signed revocation list.
- **ADDED 2026-12-10 afternoon, same session, on the owner's instruction (DECISIONS "2026-12-10 (later, same session) — licence-chunk hardening, and the bundle that was shipping the whole project") — READ THIS BEFORE ANY DESKTOP BUILD:** (1) `desktop:bundle` now ends with two new steps. `scripts/bundle-allowlist.mjs`: only allowlisted top-level entries are copied out of `.next/standalone`, and a bundle carrying anything else is refused — because a v4.9.0 route (`lib/jobs/snapshots.ts`, two `process.cwd()` joins) made Next trace the WHOLE project and `desktop-dist` had grown to 656 MB with `release-packages/`, all TypeScript source, tests and docs in it (191 MB now); every gate of the night run was green over that and the release audit never opened `desktop-dist`. `scripts/harden-desktop.mjs`: the 4 server chunks carrying the licence public key are hardened with the pinned tool in `tools/harden/` (bla-agents 3.9.1, profile `bankrupt`, +4.1 MiB) on a second pinned Node 24.22.3 fetched by checksum (`scripts/fetch-harden-node.mjs`, cached in `/.tools/`; the app still ships on 22.17.0), each proven by `scripts/harden-selftest.cjs` calling the licence functions before and after under the shipped Node. No opt-out; the first bundle on a machine needs the network. (2) Proven on Windows x64 only: hardened sidecar vs an unhardened twin identical on licence answers, 7 pages and timings, the owner's real key reads "Licensed"; one local unpublished desktop build, installer 38.78 MB (v4.8.0 local: 38.08 MB), Defender clean. **Committed as `6a66af1`, CI 48502228911 SUCCESS 6/6 — its macOS bundle job fetched Node 24.22.3 (darwin-arm64) and hardened 4 chunks (+4.03 MiB, 20.7 s, 5,764 files on the allowlist). STILL NOT proven: Linux and Intel-mac bundling (no CI job assembles the bundle there; release.yml will be the first), the Tauri WebView on the hardened build (the test build was not installed), any Playwright flow against `desktop-dist`, a Defender verdict (the local scan may have hit an excluded folder).** (3) Built WITHOUT the D2 design review — the reviewer agent was stopped by the model's safety filter; the owner ruled "Yes, build it". (4) The local 2026-11-19 `Vyuha_4.8.0_x64_en-US.msi` under `src-tauri/target/` was overwritten by the test build and removed; the test installers are in `LIVE-DESK-RESEARCH/27-BLA/test-build/` (named TEST, never to be published). (5) STILL the owner's: the bump, the tag, the release build, and the whole §0.4 item 30 morning list — nothing there changed.
- **What the forty-fourth session did (2026-12-09 23:25 → 2026-12-10 morning, the owner asleep, "Decide by your recorded answers, you review in the morning"):** W0 (B-INF fonts local + CI scan; B-CAL the 7 Dec CAS calendar, marks 15:46 / 15:50, migration 0082; B-SEC Host + Origin on every request, CSV neutralise, attachments, vault.key on uninstall, Pro check for an OPEN manual trade; B-TAX FIFO tax rows, 112A vs s.112 apart, s.70 order, s.197 12.5 %, TDS 10,000 from FY 2025-26, IPO STT add-back; B-COPY labels + the LB-14 0.69 % claim restated to the measured +18.9 %) → W1 (B-DESIGN, B-START HTTP readiness + single instance, B-FIRST trial-at-first-trade + First read + wizard, B-RESID, B-FOLLOW; B-WEB on branch `v490-web` only) → W2.0 (0084–0088) → W2 (Trade Ticket, F&O bhavcopy marks + ban history, CA packet, evidence intervals, heat triple) → W3 (behaviour model side-aware, Clinic c5.0, rulebook strip, rolling snapshots) → IN-06 data refresh → the ONE release audit (12 auditors + critic + upgrade lens → skeptic) → design review D1–D9 → 8 fix lanes → scoped re-check → `ff26420`. Seam files `tests/seams-v49-w0.test.ts`, `tests/seams-v49-w0-b.test.ts`, `tests/seams-v49-w1.test.ts`, `tests/seams-v49-w2.test.ts` found 7 real defects, all fixed (incl. CA dividend rows on the wrong account — invariant 8 — and the /performance short-option terminal value). Cold start of the INSTALLED v4.8.0 (not a cold OS boot): port 7.4 s, first 200 on `/` 22.0 s.
- **Docs vs code found tonight (recorded, DECISIONS 2026-12-10):** `lib/domain/trade-ticket.ts:174-180` + `tests/trade-ticket.test.ts:110` say Zerodha's tradewise sheet stores a short's COVER time as entryTime, while FX-PAIR read the sheet's Entry as the opening leg (no real tradewise short fixture exists); `lib/backup-format.ts:86` "these three" sits above 29 entries; `docs/owner/CODE_SIGNING.md:101` still says an EV certificate gives "Instant SmartScreen reputation" (not fixed here — owner doc).
- **Recorded, not fixed (DECISIONS 2026-12-10 lists each with file:line):** D4 the pair-legs FIFO split (DB-F2, `it.fails` kept); DB-F3 per-expiry lots / SENSEX from BSE (v5.0); Muhurat hours stated, not modelled (DB-F4); `derivativeTradingEndsAt` not wired (DB-F15); four report pages on the in-body Pro band (UA-F1 / C6, v5.0 subheader slot); the sidebar "N more" animation (DB-F14); TEST-LOW DB-F12 and the SA-F5 residual; residuals K2 / MA-F2 / MA-F3 / SA-F3; the Costs "By month" rows vs Total; `app/api/ais/route.ts:46-52` FY by `fyStartMonth`.
- **Owed by the OWNER:** the §0.4 item 30 morning list; older and still open: ~~the WDSI pre-emptive submission~~ (closed 2026-12-10: v4.9.0 submitted, no detection; owner ruling "Only when flagged" — WDSI only when Defender flags a Vyuha file); the old token revocation; the E1 / Q9 signing decision (`26-V490-V500-PLAN/SE-08-Q9-STORE-SIGNING-RESEARCH.md`); the F1 artefacts (`26-V490-V500-PLAN/F1-OWNER-STEPS.html`); the 2027 NSE holiday list is NOT ISSUED yet (a session re-probes from ~12 Dec; the calendar and alerts stop at `coversThrough` 2026-12-31); the Help review (H4); live checks of C7 / OpenAlgo / Fyers / Nuvama pulls; Fyers / Nuvama files WITH equity rows; a Telegram alert in market hours; the four hook proposals.
- **PUBLISHED 2026-12-10T16:29:32Z by the owner — v4.9.0 is Latest; post-publish proofs PASSED (latest.json 4.9.0 × 4 keys, revocations prerelease); winget manifest built from the published exe (`92FBD6B1…`), the owner submits (DECISIONS "v4.9.0 PUBLISHED by the owner").** Earlier the same evening: v4.9.0 is TAGGED (`462dd39`) and its DRAFT is deep-verified for Windows + Apple silicon; there is NO Intel Mac build in v4.9.0 (owner ruling, DECISIONS "session 45, release"); `latest.json` has no `darwin-x86_64`, so Intel copies stay on v4.8.0. v5.0 owes the Intel build fix (its test-gate half is proven: intel-gate 48605326923 SUCCESS on `macos-15-intel`, DECISIONS 2026-12-11).** The owner's answers of the day (CA packet held in code, STT / day-level Clinic / trial limit to v5.0, streak counters removed, ticket note without a grade, the changelog line kept, the Pages site unpublished) are in the same entry.
- **Post-publish proofs for v4.9.0 — the first three PASSED 2026-12-10 (bullet above); the install / cold-start / uninstall checks are the owner's machine (he installed it: "Licensed to" proven, DECISIONS "v4.9.0 installed on the owner's machine"):** `gh release list --limit 2` shows the tag Latest; `latest.json` serves 4.9.0 for 4 platform keys (windows-x86_64, windows-x86_64-nsis, darwin-aarch64, darwin-aarch64-app — no Intel, by ruling); `gh release view revocations --json isPrerelease` stays `true`; the winget manifest from the PUBLISHED exe; install off the build machine and time the cold start; the uninstall test (vault.key + `snapshots\` copied).
- **What WRONG looks like from here:** a session bumping, tagging or desktop-building v4.9.0 before the owner says so; touching DNS or Cloudflare for vyuhalens.com, or treating this repo's Pages build as the public site (it was unreachable 2026-11-19 → 2026-12-10, briefly served the 2026-11-21 copy at the github.io address, and was UNPUBLISHED 2026-12-10 by the v4.9.0 release session on the owner's "Yes, unpublish it" (`DELETE …/pages` 204) — the apex is the store; the `072ca56` Pages run failed and would have reached nobody); shipping the CA packet before TX-19's legal read; restoring "within 0.69%" anywhere (`tests/lb14-statutory-claim.test.ts`); a second `it.fails` appearing in the gate line unexplained; pushing merges without a unit run (`9bc13fe`); moving or re-creating the `v4.8.0` tag; renaming a release ASSET; a perf TIME in release copy; plus every signature in §0.3 and the archive.

### §0.1 Pickup table — one row per open item

| # | Item | Status | Resume from EXACTLY here | Closed when |
|---|---|---|---|---|
| 18 / 19 | **v4.6.0 / v4.7.0** (both PUBLISHED; winget manifests HELD) | **DONE — 4.7.0 IS in winget** (microsoft/winget-pkgs#473843, merged 2026-11-07, opened by a community maintainer, `pl4nty`, not the owner) | nothing | closed |
| 21 | **v4.8.0** (every wave ✓ → audit + fix wave ✓ `8e2d31a` → rows 23/25 ✓ → bump + copy ✓ `b2bfbcc` → pre-tag fixes ✓ `5b5bfb2` → tag ✓ → release run 3/3 ✓ → `release:verify --deep` ✓) | **PUBLISHED 2026-11-20T02:00:21Z; post-publish proofs PASSED; IN WINGET (#484636 merged 2026-11-20T04:45:09Z)** (Latest; `latest.json` 4.8.0 × 6 platforms; `revocations` prerelease; `release:verify --deep` over the published bytes: 3 × `4FF85F3BBE1DA21D`, all verify; winget manifest from the PUBLISHED exe, SHA-256 `30EA5A4245DD4937C3B5E5B301060B7D26B7CCE30C7A90F05AFE221DDEADD410`, 38,062,722 B, `winget validate` OK) | OWNER: WDSI; an off-machine install of the published exe with the cold-start reading (row 24) | closed (winget merged); the two owner items move to rows 24 / owed |
| 22 | **First-run onboarding** | **BUILT in v4.9.0 W1** (`e2fb601`: B-FIRST — the wizard blocks on the very first launch only, "Three short steps"; First read once then the "Getting started · N of 6" pill; migration 0083 `first_read_seen_at`; the trial starts at the first trade imported or entered; clean-journal probe passed at the W1 gate) | — (the wizard opens only once the dashboard mounts — a first launch on another route never shows it until `/`; recorded for the audit, not a defect ruling) | closed when v4.9.0 ships |
| 23 | **macOS is sold** | **DONE in v4.8.0** (`1b20bc3`, `d8f3ee1`, `5b5bfb2`) | — (guards `tests/platform-copy.test.ts`, `tests/client-package-names.test.ts`; §7.5 is now HISTORY) | closed |
| 24 | **Cold start takes 2–3 minutes** (owner 2026-11-19) | **PARTLY: v4.9.0 W1 B-START** (`24cdbf2`): readiness is HTTP `/api/health` echoing a per-launch boot token (180 s, fail-fast on child exit, a failure page with the reason + log path + Retry), a second launch focuses the window. Installed v4.8.0 traced 2026-12-10 01:05 (not a cold OS boot): port 7.4 s, first 200 on `/` 22.0 s, warm 0.1 s | the owner's v4.9.0 desktop build, then a cold-boot trace with Defender recorded (owner, admin) and the off-machine install | a measured cold start has a budget and a probe that holds it |
| 25 | **Shell height defect** | **FIXED in v4.8.0** (`0570f47`) | — (guard `e2e/z-shell-geometry.spec.ts`) | closed when the owner sees it on the installed v4.8.0 |
| 26 | **Store VYUHA page** (owner 2026-11-19) | **PLAN WRITTEN** — the store session builds it | `docs/owner/STORE-VYUHA-PAGE-DESIGN-PLAN-2026-11-19.md` (now says Windows + macOS); pictures from `public/help/store-aurora-flat/` | the store session ships the page |
| 27 | **Self-host the three `next/font/google` families** | **DONE in v4.9.0 W0** (`072ca56`, B-INF IN-01: 16 woff2 subsets in `app/fonts/`, sha256-pinned in `tests/fonts-local.test.ts`; CI scans for `next/font/google`) | — | closed (offline `next build` EXIT 0 at every gate) |
| 28 | **SEBI 15 Oct 2026 CAS circular (7 Dec 2026)** + **2027 holidays** | **BUILT in v4.9.0 W0** (`072ca56`, B-CAL: dated rows from 2026-12-07; marks CAS stock 15:46, other equity 15:31, derivative 15:50; the live window ends ~15:50; migration 0082; Muhurat hours STATED not modelled; `derivativeTradingEndsAt` not wired). **The NSE 2027 holiday list is NOT ISSUED yet** | re-probe NSE's circulars from ~12 Dec 2026; then `scripts/build-market-calendar.mjs` needs the new source id + `anchor()` phrases | 2027 holidays bundled from NSE's own file |
| 29 | **Three wrong tax numbers** (T-1 / T-2 / T-3 + T-5 TDS + T-6 FY) | **FIXED in v4.9.0** (W0 B-TAX `072ca56`; the audit's MA-F1 / MB-F1 / MB-F2 / MB-F5 / MB-F7 and the pre-2018 FMV defect in `69626dc` / `ff26420`) — figures a user may have handed to a CA move; CHANGELOG names each | the CA packet (TX-19 legal read, owner) | closed when v4.9.0 ships |
| 30 | **Client-package copy wrong for v4.8.0** | **CODE FIX DONE in v4.9.0** (W0 SE-04 `072ca56`: `src-tauri/installer-hooks.nsh` copies `vault.key`, gated + arrival-checked; FX-DATA `ff26420` copies `snapshots\` too; PRIVACY + INSTALLATION_GUIDE: restore BOTH files, same Windows user, same PC) | the uninstall test on the owner's v4.9.0 build | the uninstall copy restores the licence key on a real uninstall |
| 31 | **The ambition research + project audit (owner page)** | **ANSWERED 2026-12-09 — all 51 (DECISIONS 2026-12-09); v4.9.0 carries them** | `VYUHA/LIVE-DESK-RESEARCH/25-AMBITION-RESEARCH/VYUHA-AMBITION-REPORT.html` — 51 questions (A–F); answered 2026-12-09 in-session (not via Export); they drive v4.9.0 | the owner's exported answers are recorded in DECISIONS |
| 32 | **v4.9.0** (W0–W3 ✓ → data refresh ✓ → ONE audit ✓ → fix wave ✓ `ff26420`) | **TAGGED `v4.9.0` = `462dd39` (CI 48549152948 6/6); DRAFT built for Windows + Apple silicon and deep-verified (2 × `4FF85F3BBE1DA21D`); NO Intel Mac build — owner: "V 4.90 WITHOUT INTEL , But remember need to fix this in 5.0 . I will update the clients same"** (Release run 48555081398: Intel timed out twice in its test gate, `tests/edge-clinic.test.ts` 1,521 ms locally) | **CLOSED 2026-12-10: published by the owner, v4.9.0 Latest, post-publish proofs passed**; the Intel build moves to v5.0 (§0.4 item 31) | `gh release list` shows v4.9.0 Latest — MET |
| 33 | **Website copy (B-WEB)** | **on branch `v490-web` df52bd8, pushed, NOT merged** — (corrected session 45) the public site is the STORE; `docs/sales/landing-page.html` on `main` still carries "nothing you enter ever leaves it" (:492) and no "0.69" (grep 0) | CORRECTED 2026-12-10 (session 45): merging deploys NOTHING public — vyuhalens.com is the store; the content went to the store's session as source text (DECISIONS "2026-12-10 — vyuhalens.com is the store") | the store publishes the copy |
| 11 / 13 | Hook proposals ×4; `fleet-tune` | operator-owed ×4 / run 2026-10-01 | `~/.claude/coord/learnings/HOOK-PROPOSALS.md` (all `[PENDING]`) | markers flipped; weekly |
| 20 | **Build-credit system** | **BUILT** outside the repo | `~/.claude/SONNET-SHADOW-LOG.md`; every close-out DECISIONS entry carries a `credit-ledger.mjs` line | a role admitted 3/3 or failed |

### §0.2 Decisions taken this session under the decision policy (the owner may overrule)
**Forty-fourth session, the night run (2026-12-09 → 10) — DECISIONS 2026-12-10 "v4.9.0 night run (session 44)" holds each, with the rejected option where one was recorded:** A4 / A5 / A6 supersede DECISIONS :8500-8504 / :8413 / :307-309; opening-leg sizing supersedes :2129; LB-14 restated to the measured +18.9 %; E6 manual entry starts the trial; 0083 = `first_read_seen_at`, W2.0 = 0084–0088; tickets lose their trade links on a restore without `trade_tickets`; F&O marks store traded underlyings only, 60 sessions; Clinic c5.0; B9 read as "no streak mechanic"; D4 deferred; MA-F4's ₹5,000 threshold rejected (invariant 3); Muhurat stated not modelled. **Forty-third session (2026-11-19 → 20) — DECISIONS 2026-11-19 ×5 + the close-out; LEDGER D-29:** pin `macos-15` (*rejected `macos-latest`*); `<main>` `relative` (*rejected html/body overflow hidden*); THREE per-platform client packages with the installer renamed inside, release assets unchanged (*rejected: one Mac ZIP; renaming assets*); the macOS minimum 11.0 from the bundled Node's table (*rejected: keeping 10.15*); row 24 kept OPEN after measurement (*rejected: a start-up change after the one audit*); `NODE_COMPILE_CACHE` not adopted (no win); the dashboard's browser-side +170 ms recorded, not held; the Windows release leg re-run a THIRD time on FAIL-AJ (*rejected: self-hosting the fonts after the tag — that moves the tag*). **Owner (this session):** macOS "Sold openly now", "Same licence + price", a separate Mac package with clear names, the Open Anyway first open confirmed; the perf sweep "Ping me, I'll idle" — he idled on the ping. **Owner, 2026-11-20 00:42 IST (the ambition night, DECISIONS 2026-11-20):** budget ≤ 50 % weekly / Fable 20 % with "no half way jobs" and a project audit; the stale OneTradeJournal row "Publish as is, fix in 4.9.0"; ideas may reopen rulings (each a flagged question); UI/UX/motion research by a senior designer agent; a combined Fable check (his word, that night). The forty-second session's decisions stand (archive).

### §0.3 Verification — PASS and FAIL signatures (V3–V6 of the v4.4.0 era are in the archive)

**V1 — CI on the newest CODE sha.** `gh run list --limit 5`; judge only the run whose `workflowName` is `CI` with 6 jobs. **PASS:** `success`, 6/6. **Every "re-run ONCE" below (FAIL-B / AJ / AM, and V2's FAIL-J) is evidence-gathering, never the end (owner rule; DECISIONS, the 2026-12-11 session-45 morning entry "owner rule: 5 WHYS + blast radius + fix effect …"): count the occurrence from ATTEMPT 1 (a green re-run hides the red in `gh run list`; read attempt 1 of every `run_attempt > 1` run), and a second occurrence of the same class, or one critical/major, goes to the `root-cause` skill: 5 whys, blast radius, fix effect, before any fix. Since 2026-12-11 a red e2e leg uploads `test-results/` (error-context.md + screenshot) and `playwright-report/`: read them first.** **FAIL-B** — a job red with a timeout / network / cold-runner signature: re-run that job ONCE; never re-tag; red again on a DOCS-only commit whose code sha is green: record it and move on. **FAIL-G** — macOS Playwright red with ONE spec dead on `ECONNREFUSED :3100` and the dev server's memory-threshold restart line: the heap watchdog. **FAIL-H** — BOTH Playwright jobs red on ONE spec with `strict mode violation`: pin both, never `.first()`. **FAIL-K** — a Playwright spec asserting a market-open/closed label or a mark minute: re-pin to the calendar's answer. **FAIL-R** — `z-hubs.spec.ts` red on `config-level redirect: expected 307`: fix the config, never the spec. **FAIL-U** — `zz-console-audit` red on `/settings`, `/atlas` or `/live` with a React key or render-phase warning: a PRODUCT regression, never a flake. **FAIL-V** — `z-atlas.spec.ts` red on "cache did not grow" or a cohort/dark-state assertion: read the shared-DB order. **FAIL-AH** — `z-help.spec.ts` red on `toBeFocused`: a PRODUCT regression (a `waitForLoadState` timeout on a slow run is FAIL-B). **FAIL-AJ** — the macOS "Desktop bundle assembles" job red with `next/font/google queries have exactly one entry` while the other five are green AND the app/lib/components diff is empty: `gh run rerun <id> --failed` ONCE. **FAIL-AM** — `z-edge-clinic.spec.ts` stuck on "Computing the Clinic" on a COLD cache: rerun once. **FAIL-AP** — `z-live-positions.spec.ts` red on the free-wire payload assertion: a PRODUCT leak. **FAIL-AS** — `z-telegram-alerts.spec.ts` red on `getByTestId('telegram-alerts')` not found: the Settings page stopped passing the card's `alerts` prop. **FAIL-AU (new)** — `e2e/z-broker-pulls-c6.spec.ts` red on the paste box or a network error: the pull answered something other than a 409 BEFORE any network call (a regression in the route's order: consent → cache → 409) — a PRODUCT defect; the spec never contacts a broker host. **FAIL-A / C / D / E / F** as before (archive).

**V2 — the gate.** `rtk proxy npm run verify` (heavy; coord serialises it; a builder NEVER runs it — the session does, alone, or through the `vyuha-verify` skill; **FAIL-J**: timeouts in files the wave does not touch, each green alone → count the machine's processes, wait, re-run ONCE, and count it per the V1 rule above; a FAIL-J file's skipped tests show as extra skips). **PASS:** exit 0 and the RAW vitest line `Test Files ≥ 680 passed`, `Tests ≥ 14921 passed | 1 expected fail | 35 skipped` with `VYUHA_LICENSE_PEM` set — the ONE expected fail is `tests/pair-legs-fifo-head.test.ts` (D4); a second one is a regression (W2 emptied the `[RECORDED-W2]` list, 2026-12-11). **Also run `npm run test:load`** (CI runs it, `verify` does not — `e2fb601` went red there on a load pin). **FAIL-J under a loaded machine (the fortieth session):** two full-parallel runs timed out in 4 then 6 tree-scan tests (`egress-guard`, `side-column`, `r-provenance-seam`, `market-calendar`, `stock-universe`, `backup-roundtrip` — a different set each time, 264 s against the usual ~140 s) — run the four stages separately with the test stage at `npm run test -- --run --maxWorkers=4` (413 s, green) and say so; CI is the full-parallel judge. **FAIL-AZ (new, the release session)** — `tests/currency-refusal.test.ts` H1–H4 red: the route stopped calling `refuseCurrencyRows` on the parse result (H4 drives the real route), a parser's venue-cell refusal was removed (H3a–H3g name the parser), or `withCurrencyRefusals` overwrote instead of unioning (H2); an EXISTING Zerodha / Upstox / Angel One pin moving is a regression in the guard, never a pin to loosen. **FAIL-AX (new, C7)** — `tests/openalgo-stream*.test.ts` or `tests/seams-v47-c7.test.ts` red DURING IST market hours only, in a file C7 does not own: a test built `createOpenAlgoProvider()` without `isLiveWindow: () => false` and tried a real loopback socket — make it hermetic (the C7 edit to `tests/seams-v41.test.ts` is the pattern), never loosen the stream. **FAIL-AY (new, the audit fix wave)** — `tests/edge-clinic-db.test.ts` golden hash red after any change under `lib/analytics/edge-clinic*.ts` / `journal-kelly.ts`: ENGINE_VERSION (now `c5.0`, v4.9.0 FE-13) bumps and the hash re-pins in the SAME change (FAIL-AN); `tests/dashboard-aggregate.test.ts` red only under `TZ=Asia/Kolkata`: a local-midnight `Date` crept back into `weekDelta` (M-B2). **FAIL-AV (new)** — `tests/positioning-copy.test.ts` or `tests/seams-v43-fixB.test.ts` B10 red on "summary N and table M must both equal" right after a broker leaves `UNVERIFIED_PULL_BROKERS`: the landing page / pricing comparison count must move in the SAME patch — and the landing page deploys live, so that patch is a release decision. **FAIL-AQ** — `tests/seams-v43.test.ts` S1 red on a NEW `DialogDescription` site: use `text-sm` or inherit. **FAIL-AN** — `tests/edge-clinic-db.test.ts` red on the golden-report hash: bump `ENGINE_VERSION` AND re-pin in the same commit. **FAIL-AO** — a dev server where EVERY page 500s on `no such column`: `npm run db:migrate`. **FAIL-AL** — `duplicate column name` right after a new migration: rewind a NAMED idx (L-54). **FAIL-AI** — a doc/copy pin red on the WINDOWS CI job only with `not to match` or a block-terminator miss: normalise `\r\n` in the test's read helper. **FAIL-AE** — `tests/readme-claims.test.ts` red on a count: fix README, never the test; move them BEFORE the gate. **FAIL-AT** — `npm run typecheck` red in `.next/dev/types/routes.d.ts` right after a Playwright run: delete `.next/dev/types` and re-run. **FAIL-AF / AG / AC / AD / Y … D** as before (archive).

**FAIL-AK — a local Playwright batch where the FIRST spec that imports the Dhan file times out on `Detected: Dhan` or on `Commit N new trade` and EVERY later import-seeding spec fails on the same `Commit` locator:** rerun the batch clean; a spec that fails ALONE with a 200 on `/api/import` is a product defect. **FAIL-AR — a local Playwright run that dies with `Process from config.webServer was not able to start`:** a preview server owns the repo — stop it by ITS id (`preview_stop`), never by image name, then rerun. Never pipe a Playwright run into `tail`. **V7 — the release-gate Playwright pass:** 205 flows in 43 specs (`playwright test --list`, v4.8.0, re-run 2026-11-21; v4.8.0 added `e2e/z-shell-geometry.spec.ts`; the v4.7.0-era history that follows counted 159 / 160 flows in 42 specs); CI on the C5 tree `f67743e` = 37208904688 SUCCESS 6/6 after one Ubuntu rerun; CI on `e3990c6` = 37210547603 SUCCESS 6/6; CI on the C6 commit: `6648178` = 37224347508 SUCCESS 6/6 on the first pass; on C7 `4fb6d15` = 37234728649 SUCCESS 6/6 on the first pass; on the audit fix wave `4135f02` = 37262114479 SUCCESS 6/6 on the first pass; on the RELEASE commit `25fa075` (= tag `v4.7.0`) = 37272879468 SUCCESS 6/6 on the first pass. C7, the fix wave and the release commit add no spec (the desk e2e runs on the mock provider, whose strip text is byte-identical). **PASS signature:** all listed flows passed, `PROBE-END console-audit (0 message(s))`.

**V8 — the release itself.** `npm run release:verify <tag> -- --deep` must print N signatures ALL `4FF85F3BBE1DA21D` and ALL "verifies over"; after the owner publishes, `gh release list --limit 2` must show the new tag as `Latest` and `gh release view revocations --json isPrerelease` must stay `true`. `$CLAUDE_SCRATCHPAD` is NOT set inside the Bash tool's shell here — write the absolute scratchpad path. The OWNER publishes (stop after `release:verify --deep`). **Before the release build, every release:** `npm run help:shots` after the bump (L-19), grep the built bundle for a fix-wave marker that survives minification, the built seed's broker rows, the perf sweep (now including `/reports/edge-clinic`, `/arjuns-eye`, `/sizing-lab`, `/live?tab=positions` and `/import`) with an A/B against the previous tag when a route breaches OUTSIDE its recorded spread (L-51), and a migrated copy of the real journal under `next start` (L-52; L-56 for a Pro surface on a copy). **The perf sweep recipe that worked here:** `npm run perf:seed` (≈ 2 min, `data/perf.sqlite` is gitignored), then from PowerShell `Start-Process node -ArgumentList node_modules/next/dist/bin/next,start,-p,3100 -PassThru` with `VYUHA_DB_PATH` set (record the PID), `npm run perf:sweep -- --rounds=3`, then `Stop-Process -Id <that PID>` — never by image name, never the app as a background Bash task. **The coord hook refuses `perf:sweep` while ANY other session is busy (10 min after its last tool call) — it refused nine times on 2026-10-05; do not route around it. Ask the owner early: he either idles the named session (`node C:/Users/theje/.claude/hooks/coord.mjs status` names it) or runs `node scripts/perf-sweep.mjs --rounds=3 --no-fail [--base=…] *> $env:TEMP\<file>.txt` in his OWN terminal and the session reads the files.** **The A/B that worked:** `git worktree add -f ../_v<tag>-perf <tag>` → robocopy `node_modules` (16 s) → `npm run build` there → `Start-Process node -WorkingDirectory <worktree> … -p 3007` with `VYUHA_DB_PATH` = the ABSOLUTE path of `data/perf.sqlite` → sweep 3007 then 3100 → stop both PIDs → `git worktree remove --force` + delete the leftover `.next`. A build's `.next` is rewritten by `verify`, `desktop:build` and `npm run build` — stop the perf server before any of them. Route arguments starting with `/` are mangled by Git Bash (`/reports/x` → `C:/Program Files/Git/reports/x`); pass them from PowerShell.

**V9 — a dev-server probe.** Before blaming a wave for a 404, probe an UNCHANGED sibling route; if it 404s too with nothing in the log, the Turbopack cache is stale: stop the server, delete `.next/dev`, restart (L-18). Prove a redirect with `curl -s -o /dev/null -w '%{http_code} %{redirect_url}'`, never by reading `redirect()`.

**V2, new in v4.8.0. FAIL-BA** — `tests/client-value-imports.test.ts` red on a NEW `components/**` pair: a server component imports a constant or helper from a "use client" file — Next turns it into a throwing client reference at runtime while vitest renders it happily; move the VALUE to a plain module (the pattern: `components/edge-clinic/decay-chart-height.ts`), never add it to `KNOWN`. **FAIL-BB (new)** — `tests/positions-window.test.ts` red on a ≤ 150-row markup hash: a book inside the window must render byte-identically to v4.7.0 — the change leaked into the unwindowed path; red on "the shared read went back to the table more than once" (`select` spied, expected 1 call): the two classification resolutions stopped sharing one instruments read. **FAIL-BC (new)** — `tests/clinic-card-summary.test.ts` red on "`getClinicTrades()` was called on the card path" or "report_json was parsed": the Arjun's Eye card went back through `getClinicState()`. **FAIL-BD (new)** — `tests/currency-manual-entry.test.ts` red on an EDIT / CLOSE pin: the create-only refusal widened to existing rows (`pricesExistingRow`). **FAIL-BE (new, the audit fix wave)** — `tests/fix-a-snapshot-ask.test.ts` red on `[200, 'committed']` where it expects `[409, 'needsForce']`: `closedOnDayWithoutPull` stopped admitting a v4.7.0 whole-fold or a Data Quality join closed on the pull day — a 225-vs-150 double count is back; never loosen it. **FAIL-BF (new)** — `tests/wave2p-mtf-dates.test.ts` D5 red on the leg-count literal count: a second tx copy crept into `lib/import/commit.ts` — call `txLegCount(tx, id)`, never raise the pin. **FAIL-BG (new)** — `tests/fix-a-unjoin.test.ts` red on the round trip `shapeOf(after) == shapeOf(before)`: `closeStaleLot` stopped recording the FULL pre-join row in the audit `before`, or `unJoinStaleClose` stopped restoring from it.

### §0.4 Questions the owner still has to answer
1. ~~Before the audit fix wave~~ — ANSWERED 2026-09-26. 2. ~~Before C2~~ — ANSWERED 2026-10-03 and BUILT. 3. **Before C6 — ANSWERED 2026-10-04 (Q1–Q7) and BUILT;** still open: the first real Fyers pull pins `/trade-history`'s response fields (owner Q1 — the range reader is built then, copying Dhan's R42 `catchUpAfter` cut and the unfetched spans); Kotak Neo stays "documented, not verified" (B2). 4. Still open from before: whether the A4 / A7 decisions and the sixteenth session's §0.2 stand; row 5 / the derivative-marks schema release (archive §0.4 item 3). 5. Noted, not asked: BSE SME companies (486) DO get an AMFI band (small) — U3 names NSE Emerge only. 6. Noted, not asked: a Fyers tradebook or a Nuvama report WITH equity rows, whenever one exists. 7. **Owner review owed by ruling H4:** the Help copy in `lib/domain/help-topics.ts`, `lib/domain/help-content.ts` and `lib/domain/glossary.ts` (35 terms; 8 unused — DA-6), now including the Clinic's entry, the Lab's journal-Kelly sentence, the Live Desk's Positions-tab sentence, C5's `/live` alerts paragraph + the Signal book's "no signal alerts" line, and C6's three API help cards in `lib/domain/import-help-content.ts`, and v4.8.0's sentences: the decay card paragraph (its rupee-line rule restated by FIX-A), the Data Quality month-only pair paragraph and the Un-join sentences (Data Quality + Trades entries). 8. Noted, not asked: the "backup taken" strip step counts a backup on THIS machine only. 9. **Noted, not asked (W5):** `COVERAGE_FLOOR_PPM` 30%, the cohort floor 5 priced / 60% coverage and the group floors 3 / 8 are PROPOSALS. 10. **Noted, not asked (W6):** the legacy F&O pair is joined through the confirm dialog, and an uncovered derivative sale ALWAYS stays an opening sell. 11. **Half asked, half decided:** existing Paytm/Groww books keep their over-counted ladders until the user deletes and re-imports (LEFT AS DOCUMENTED); the ITR half BUILT in C0. 12. ~~Before C4~~ — ANSWERED and BUILT. 13. ~~Noted (release)~~ — folded into item 14. 14. **ANSWERED 2026-10-01** (D-16 → C0; IPOs into `/reports/itr`; OPEN-ALGO-CHARTS; the model policy, refined 2026-10-03). 15. **Noted, not asked (the C0 design review):** the IPO STT s.48 add-back is missing on BOTH tax surfaces **[FIXED in v4.9.0 W0 B-TAX D8 `072ca56`: `lib/queries/tax-itr.ts` takes sttCtt from the charge breakdown; the IPO FMV half stays open]** (₹1 on ORACLE-LOOSE); grandfathering pre-2018 IPO lots needs an IPO FMV column (LOW). 16. **Noted, not asked (C1, D-17):** every Edge Clinic threshold (minN 20, minArm 15, W 30, k 0.5 / h 4, q 0.05) is a session decision the owner may overrule — the sizing floor is the OWNER's 30 (C3 K2). 17. **Noted, not asked (C2, D-18):** experiment writes are not audit-logged; an experiment counts trades closed from the day after it starts; grading trades raises m and can demote an `established` cell. 18. ~~Before C3~~ — ANSWERED and BUILT. 19. **Noted, not asked (C3, D-19):** on the owner's account 1 every closed trade is cap-R, so its Clinic sizing card and the Lab's journal Kelly read "0 of 1,292 … record stops" until stops are recorded; a bonus lot typed at basis exactly 0 leaves the sizing sample. 20. **Noted, not asked (C4, D-20) — release candidates:** rights issue / buyback / delisting chips (P5 deferred); `app/api/positions/risk/route.ts` falls back to the STORED planned stop (pre-existing, invariant 4 adjacent); the Charts tab's "% of capital" column prints risk at stop ÷ capital; the Atlas daily snapshot's checksum excludes classification; ~~the Positions table is not windowed~~ (v4.8.0 P1, `09ac300`: the largest 150 + Show more); `zz-console-audit` visits `/live` on the Charts tab only; EIDPARRY and SKFINDIA disagree with the universe and stay sector-only. 21. ~~Before C5~~ — ANSWERED and BUILT. **Noted, not asked (C5, D-21) — release candidates:** delete + re-import of a trade the same day sends a second alert (new id; accepted, pinned); an alert failure that overwrites an un-cleared digest record loses the digest trace when a later alert succeeds; the alert path's real-network success is unproven in the tree; the Angel One "one sign-in" is proven by instance count; alerts stop for every position at `coversThrough` 2026-12-31 until the 2027 calendar is bundled; the ack-stale / telegram-off / alerts-off status lines never render (pinned in `tests/seams-v47-c5.test.ts` S2). 22. **Noted, not asked (C6, D-22) — release candidates:** **[FIXED in v4.8.0 — X1 `1f4c48e` (the readers pair on `pairKeyOf` / `monthKeyOf`; month level ASKS, S6; OpenAlgo in the snapshot set, S7) and the audit fix wave `8e2d31a`; what remains is item 28's list]** the R4' raw-string readers — auto-close (`close-open-lots.ts`), the snapshot supersede key, legacy-short and the echoes note still compare the RAW tradingsymbol, so an OpenAlgo-opened lot sold by a native pull lands as a separate opening sell (pinned in the harness); **[v4.9.0 W1 B-RESID `e2fb601`: the `kiteUserId` re-save FIXED; `broker-connect-gate.ts` gains the three cases; Fyers BSE `-A`/`-B`/`-T` stripped only with a `BSE:` prefix — real `-B` tickers stay open until a real fill; `zz-console-audit` now visits `/import`]** a Zerodha re-save with an API secret drops the stamped `kiteUserId` (`app/api/import/broker/route.ts`, pre-existing); a Kotak EMPTY trade book answered with a non-"Ok" `stat` would read as a 502 (undocumented by Kotak); a Nuvama session minted 00:00–00:30 IST ends at that night's 00:30; when the NEWER of two connections for one client logs in first, neither pull refuses and only Data Quality flags the pair (S5e); `broker-connect-gate.ts` lacks the three new cases (the card ORs `pullSaveBlocked`); Fyers BSE group suffixes (`-A`/`-B`/`-T`) are not stripped; the C6 pulls' real-network paths are unproven in the tree (every test stubs `fetch`); `zz-console-audit` does not visit `/import`. 23. **Noted, not asked (C7, D-23):** the stream's real-network path against a real broker feed is unproven (the wire test runs the REAL Node WebSocket against an RFC 6455 stand-in scripted from R11 — owner-owed live check above); the stall rule compares a frame's ltp|volume with REST's, so an adapter reporting volume differently on the two paths would cause false reconnects; `blockedReason` rides `DeskFeedInfo` rather than `FeedInfo` (a cleanup). 24. **Recorded, not fixed (the release audit's stopping rule — LOW test-only; DECISIONS 2026-10-05):** **[v4.9.0 W1 B-RESID IN-08: T-A1 measured (hooks 3.1–4.5 s under parallel load, over the 3 s budget — recorded), T-A2, T-A3, T-B3 and RC-2 DONE; T-B4 not (no definition)]** T-A1 raised timeouts without a measured local time (`tests/harness-book-sequences.test.ts:812-906`, `edge-clinic-db:85`, `journal-kelly-route:69`, `seams-v47-c3:44`); T-A2 the Kotak egress pin's regex misses a template / property fetch argument; T-A3 `tests/seams-v47-c6.test.ts:68`'s header still names fixed `it.fails`; T-B3 the alert job's stop-after-first-failed-send unpinned; T-B4 the cross-source monthLevel branch; RC-2 the Positions card's "Open in Lab" unpinned; the Angel One auto-pull's currency note is unpinned (no Angel fixture in `tests/auto-pull.test.ts`); UJ-5 (pre-existing) the desk's account-filter chip survives an account switch; UJ-8 the over-cap alert summary is a lower bound (by design); a Zerodha Console P&L summary total still includes refused currency charges; the Clinic's chronological / tilt / expiryRegime keys stay on `sellDate`; the Lab's own Kelly row is the classic f (per 1R only when L̄ = 1R). 25. **Noted, not asked (the release session, D-25 / D-26) — v4.8.0 candidates** **[v4.8.0 `09ac300` CLOSED these — the venue module, the WeakMap, the Angel One / Upstox venue rule, the Tax P&L `Segment` (a warning), manual entry (refused on create), NCDEX in the mapper (refused and named), the counts, the Fyers reference rows, `/live?tab=positions`, the `/arjuns-eye` card — EXCEPT the ones item 26 lists]**: the currency residuals (a contract whose NAME is outside both grammars in a file with no venue cell still imports; the Angel One Tax P&L's `Segment` column is not read; `angelone-upstox.ts`'s own `statesCurrencyVenue` misses the compound cells; a currency trade typed by hand is not refused; NCDEX in the generic mapper; footer / `reported` totals and `fyers-realised-pnl` reference rows still include refused rows; `sourceRows` counts a row removed by name; the venue rule belongs in a `lib/import/currency-venue.ts`; the mapper's names ride a WeakMap keyed on the `trades` array); `/live?tab=positions` 3,354 ms on 3,460 open positions (not windowed); `/arjuns-eye` +21 % and `/live` +10 % against v4.6.0; `sector-map.json` still bundled (8 fallback-only ISINs); README.md's "grab your platform's build" beside "no macOS build"; the Nuvama "8 hours or 00:30 IST" session sentence is Nuvama's documented behaviour, enforced nowhere in the tree; the bundled snapshots were not refreshed for this minor release. 26. **v4.8.0 residuals after `09ac300` (noted, not asked):** a currency contract whose NAME is outside both grammars in a file with no venue cell still imports (no fix exists — nothing else in a Dhan P&L row identifies it); `dhan-realised-pnl`'s `sourceRows` still counts its skipped Currency-block rows; `/live` still ships ≈ 5 MB of wire rows for 3,460 positions on both tabs; the open Risk lens still renders one row per stopped position and the footer lists every no-stop symbol; `lib/queries/atlas.ts:486,495` makes the double instruments read P1 removed from the desk; `k` with nothing focused lands on the last SHOWN row; the Positions note and the decay card print "3460" / "6452" without grouping **[FIXED in v4.9.0 W0 LB-16: en-IN grouping]**; `/strategies` step 2 (the hidden catalogue rendered on first open); a decay cell that is all cap-unit reads "+0.55 cap" with a cap-unit note and no rupee line (on the owner's account 1 every closed trade is cap-R, so no rupee line shows there until stops are recorded); the decay card's loss colour needs an alarm AND recent < usual; the decay chart's drawing, its print rendering and `LazyMount` firing inside `<details>` are unverified; `tests/positions-window.test.ts`'s `beforeAll` takes ~4 s locally (over the 3 s budget; commented); `sector-map.json` still bundled; README.md's "grab your platform's build"; the Nuvama session sentence. 27. ~~To ask when onboarding opens~~ **ANSWERED 2026-12-09** (row 22; DECISIONS 2026-12-09 "the v4.9.0 pre-wave"). The original list: what "mark" means in "import → mark → first review" (a planned stop / "Mark reviewed" / MTM marks); whether "first review" is one trade reviewed or the weekly ritual, and whether a Pro-only step may sit on the free dashboard during the trial; extend the wizard and strip or replace them, and keep the blocking modal; a sample book (synthetic or a fixture; a throwaway account or a separate file); a trial-day count on the dashboard (the `ReviewOpenCard` "no adverts on the dashboard" rule); whether capital stays optional (owner Q4, 2026-09-02); keep the wizard's Telegram step; a Help entry for setup (H4); whether upgraders who dismissed the strip see the new flow. 28. **X1, non-blocking (the reviewer's):** a bundled expiry-day snapshot (owner-downloaded exchange contract files) would make month-level pairs exact — its own wave after X1; recorded residuals: Fyers BSE group suffixes, a renamed ticker, a delivery lot bought on NSE and sold on BSE; PROBE-3 (counting the split pairs on a copy of the owner's journal) was skipped — no backup copy was at hand; the release session's upgrade on a FRESH backup-API copy is the place to count them. 29. **Recorded, not fixed (the v4.8.0 release audit's stopping rule — DECISIONS 2026-10-05 "forty-second session close-out"):** R-1 the month-only tick and the Trades Undo button have no DOM test; T-3…T-9 and M5-4…M5-7 (LOW test-only); `statedDays` walks closed rows of the month book (a long-closed same-month weekly makes a month-only pair permanently ambiguous — the ruling's literal text); a row click can still narrow the Positions window; the dq-join 409 sentence says "this pull's earlier sale" when the joined sale came from a file; the applied 0081 `.sql` header still says "ENGINE_VERSION does not move"; H-1 / H-2 adjudicated not defects. 30. **The v4.9.0 morning list (DECISIONS 2026-12-10 "v4.9.0 night run (session 44)"):** the bump, tag and desktop build (his); TX-19's legal read of the CA packet (blocks shipping it); the `v490-web` content (sent to the store's session 2026-12-10; nothing to merge or publish here); MTF inputs (two local files for Angel One and Groww); the Defender recording (admin); off-machine + Mac installs; the uninstall test; screenshots (Light / Dark); a Zerodha tradewise SHORT export (settles the entryTime contradiction); the FY 2024-25 ₹1.25 L exemption question for a CA; a day-level prior for untimed books (recommended, not built); the streak cards vs ruling B9; SB-F1 the never-importer pending trial; the ungraded ticket note (the route requires a grade); the settle-aware STT engine rule (LB-14's +18.9 %); TX-17 tender export (not built); the B7 / F4 disclosure read-backs in `26-V490-V500-PLAN/W2-REVIEWS/W2-B-REVISE.md`; First read behaviour "not computed" on a first visit; ruling A-1 (a stored contract mark outranks a fresher mtm). 31. **v5.0 web application — ALL FOUR GROUPS ANSWERED 2026-12-10 (session 45; DECISIONS 2026-12-10 (session 45) "v5.0 web application: the research, the skeptic's corrections, and the questions still OPEN" for groups 1–2, and its follow-up "2026-12-10 (session 45, after the tag) — v5.0 web application: every question group answered" for the host, AI, extras and group 4):** one SQLite file per user behind D53's port; Cloudflare in front, Oracle Always Free behind; the store as sign-in provider; traced AI on the owner's trial key capped at $190; K2 / K4 / K5 / K7 approved; files now, API sync per broker only when Q61 is met; top 12 Indian brokers, IBKR next; SENTINEL as the scanner module; a public changelog on the store. Evidence: `VYUHA/LIVE-DESK-RESEARCH/28-V500-WEB/` (`QTABLE-v500-web.md` first). **BUILT so far (2026-12-10/11, session 45 — the night run):** W0 `b672383`, W1 `711007a` + `7e9ad8c` (storage port, leak harness, the request spike, every entry point bound, (app)/(public) route groups), W2 `f794c19` (the 16 breakers fixed — RECORDED-W2 = 0; PLATFORM D99 and D48 enforced in code), W3a-0 `3268f88` (D48 broker refusal on web; the scanner sees tenant-memo state); R1 and R2 designed and reviewed (`29-V500-BUILD/R1-*`, `R2-*`); every wave gated (verify, e2e 205, load, spike, skeptic, prose pass). **R2 Q1–Q3 ANSWERED 2026-12-11 morning** (one Vault master key wrapping a per-user key; full IP in the 180-day log; beta Pro via app invite codes — DECISIONS "owner answers R2 Q1–Q3"); W3a D-CONTROL / D-KMS / D-SCHED / D-OPS are unblocked and build R2 as revised by R2-REVIEW's 11 binding revisions. **W3a BUILT 2026-12-11 (session 46; DECISIONS "2026-12-11 (session 46) — v5.0 W3a"):** prep `05fdebc` (registry fragments + contract stubs), lanes `f57b4d0`, F4 B′ + seam pass `3237d7c`, fix round `36e4193`, then the load-suite root-cause fix and the records; F2 and F4 CLOSED; CI on `656df22` 48744918056 SUCCESS 6/6 on attempt 1 (`57941c3`'s Windows red was the seam helper's temp path — DECISIONS). W3a leaves for W4 (owner): the OCI Vault / dynamic group / policy, the tunnel, the bucket, every UNVERIFIED point in `deploy/oracle/RUNBOOK.md` (instance-principal federation, KMS REST paths, OCI S3 SigV4, Litestream reload). NEXT: W3b (D-AUTH, D-PRIV, rev. 3's requestTenant enforcement of deletion-pending / purged, rev. 9). **PLANNED 2026-12-10 (DECISIONS "2026-12-10 (session 45, the plan) — v5.0 wave plan, the skeptic's corrections, and six owner answers"; plan `VYUHA/LIVE-DESK-RESEARCH/29-V500-BUILD/00-WAVE-PLAN.md`, its §7 and §8 override its draft text):** Oracle Mumbai (Hyderabad fallback); origin lock = Cloudflare Tunnel; invite-only beta of ~50 with free Pro; one legal read and the beta waits for the privacy section; O-1 brokers / O-2 SENTINEL, O-3..O-5 open until R6; v5.0 stays unsigned. NEXT: W3a (R2 + R2-REVIEW; DECISIONS 2026-12-11 morning entries).
---
## 1. What Vyuha is

A trade journal for Indian retail traders — desktop or web, the trader chooses (owner directive
2026-09-05). Vyuha Desktop ships as a **Tauri desktop app**
(Windows and macOS 11+ — Apple silicon and Intel — under one licence and price since 2026-11-19) with a Next.js standalone server running as a Node sidecar. Commercial
product with per-buyer licensing, a 7-day offline full-Pro trial, and a free tier that never
holds a user's own record hostage.

The product's differentiator is *honesty*. The old "within 0.69%" charges claim is NOT reproduced (v4.9.0 W0 LB-14):
on tests/fixtures/dhan-gtr-real.csv (92 rows) the engine's statutory charges excluding brokerage are ₹32,691.25 against
the broker's ₹27,483.96, +18.9% (STT +21.9%, stamp +15.4%; exchange transaction charge and SEBI fee within ₹0.02) —
pinned in tests/lb14-statutory-claim.test.ts; the copy now states exactly that.
Reports return "—" rather than invent a denominator.

Positioning, pricing and the launch sequence live in `docs/owner/MONETIZATION_PLAN.md`.

---

## 2. History — the v4.3.0 build chain up to fix wave F1 `5f7f098` (NOT the current state — §0 is; this heading claimed "Current state" until 2026-09-11, R23) — as recorded at F1, 2026-09-11 IST (`npm run verify` EXIT 0 — **379 files / 7,661 passed / 35 skipped**, the raw line; CI 34571547482 SUCCESS 6/6; the desktop rate-card refresh now keys on the 5-column `charge_config_uq`, runs in one transaction, keeps the user-edit guard and has its own handler — DECISIONS "2026-09-11 — v4.3.0 STATE §0.3 V3/V4/V5 … and F1"; scoped round 1 = 8 → 8, money 0 → micro fix wave F1-2 owed) — before it: AUDIT LADDER CLOSED AT ROUND 9; MICRO FIX WAVE 8 = `5a15aa1` (378 files / 7,646 passed / 35 skipped; CI 34564133527 SUCCESS 6/6; **fix wave 6 `5bbed43`** — the confirmed ref is the confirmed HISTORY: an accepted reply replays the gesture's action through `shelfReducer` with the route's re-read as `present`, a refusal reverts wholesale (R6-U-1), five pins rewritten, `sameSelection` body pinned; CI 34558028790 6/6; DECISIONS "2026-09-11 — v4.3.0 audit round 6 (scoped)" — **fix wave 7 `5015f65`** — nesting slices + occurrence-count pins over the reply callback, a harness test through the stale-accepted branch, R7-U-1 (an undo/redo replayed on a depth-diverged confirmed stack) RECORDED with its comments corrected, the source-shape caveat WIDENED by ruling; CI 34562338623 6/6 (attempt 2 after an Ubuntu e2e flake); DECISIONS "… round 7 (scoped)" — **micro fix wave 8 `5a15aa1`** — the per-reply slice reaches `run`'s end, `using|enum` pinned, test file only; DECISIONS "… round 8 (scoped, test-integrity only)" — **round 9 over `5015f65..5a15aa1` = 17 → 0, skeptic upheld; NOT bumped, NOT tagged; §0.3 V3–V5 not yet run**; earlier chain: wave 1 `265d684` → rounds 1–2 → **wave 2 `a00ddd0`** (CI 34472737988 6/6) → rounds 3–5 → fix waves `f167e6c` / `34db076` / `5494d9f` (DECISIONS rounds 3, 4, 5 (scoped))). **v4.2.0 remains the PUBLISHED release** (section below, unchanged).

> **Wave 2 — what changed, the file that makes each true** (`docs/DECISIONS.md` "2026-09-10 — v4.3.0 wave 2"): the 40-row
> `StrategyDef` catalogue + `matchStrategy` + per-symbol grouping with split-on-match-failure + UL legs + §7 nearest-expiry with a
> separate `notComputed` discriminator + §6 cap labels `lib/analytics/strategy-catalogue.ts`, `lib/analytics/strategies.ts`
> (`tests/strategy-catalogue.test.ts`, `tests/strategies.test.ts`; the 16 legacy names pinned byte-identical) · **migration 0071**
> `strategy_shelf_json` (a preference: travels in backups, in `BASELINE_SETTINGS_FIELDS`) + `lib/domain/strategy-shelf.ts`
> (envelope `{v:1,selected}`, the 8-tile `DEFAULT_SHELF`, the repo's first undo/redo reducer) (`tests/strategy-shelf.test.ts`) ·
> `POST /api/strategies/shelf` (Pro-only, zod union, one audit row, re-read response) `app/api/strategies/shelf/route.ts` +
> `PRO_FEATURES` `/strategies` **partial** (`tests/strategies-shelf-route.test.ts`, `tests/pro-gating.test.ts`) · the screen:
> `getOpenUnderlyingPositions()` `lib/queries/trades.ts`, `withholdForFree` before the RSC payload (free = "Custom (n legs)" +
> ProLock, name never on the wire), shelf strip / browse drawer / undo / redo / restore, the accent "How this works" link
> `app/strategies/page.tsx`, `components/strategies/*` (`tests/strategies-page.test.ts`, `tests/strategies-copy.test.ts`) · the
> **Options Help Desk**: 40 four-part entries FREE, highlighted section atop `/help`, `#options-<id>` anchors, union search +
> palette `lib/domain/options-help.ts`, `lib/domain/help-content.ts`, `components/system/help-desk.tsx`,
> `components/system/command-palette.tsx` (`tests/options-help.test.ts`) · SEBI F&O line once on `/strategies` and once atop
> the Options help (`SEBI_FNO_FACTS`, no URL) · the nine remaining independent-sign sites → `lib/format.ts` `signedNumber`
> (`tests/risk-signs.test.ts`; the `seams-v43` rom pin flipped) · seam file `tests/seams-v43-wave2.test.ts` (49 + 4). **Owed before
> the tag:** the six-dimension audit + skeptic over wave 2, fix waves with their own audits, the bump (0071 paragraph, CHANGELOG,
> README "Now", chips), the 11 release steps, the owner's laptop smoke test.

> **Fix wave 1 (audit round 1, 2026-09-10) — what changed, the file that makes each true:** the lot identity model — a lot keeps
> its born-with `dedupHash`, consuming SELLs become `dedup-alias:` notes, `lotIdentityHashes` / `isLotIdentityFrozen` /
> `withLotCloseNote` in `lib/import/close-open-lots.ts` (`tests/auto-close-identity.test.ts`) · same-file FIFO: rows a file
> inserts join the book so a later SELL in the same file closes them, preview == commit (`lib/import/commit.ts`,
> `tests/auto-close-fifo.test.ts` now 21) · the Paytm restore re-key skips frozen rows (`lib/db/data-fixes.ts`) · Dhan history
> charges allocated per fill by FIFO consumption with exact remainder splitting, `allocateFills` (`lib/import/api/dhan.ts`,
> `tests/dhan-api.test.ts`) · a sell-only `/positions` row is dated today with `basisUnknown` · Data Quality: only PLAIN copies
> are removable, grouping by every identity hash, the group described by its own row (`lib/analytics/data-quality.ts`,
> `lib/import/broker-identity.ts`, `app/data-quality/actions.ts`, `tests/data-quality.test.ts`) · dialog try/finally, spot-chip
> focus restore, Dhan-only gap line · `tests/client-value-imports.test.ts` sees default imports, barrels and awaited dynamic
> imports · seam file `tests/seams-v43-fix1.test.ts` (11). Rulings: 06-ANSWERS "v4.3.0 audit-round-1 rulings" and "v4.3.0
> wave-2 pre-build rulings" (40 catalogue rows; free tier sees "Custom (n legs)" + a Pro chip).

> **What `265d684` is:** the owner's six-item application-fix list from ten screenshots of the installed 4.2.0, each verified
> against the code before its ruling (`VYUHA/LIVE-DESK-RESEARCH/06-ANSWERS.md` "v4.2.1 rulings"). The file that makes each true:
> splash tagline + strap removal `src-tauri/loading/index.html` (`tests/splash-copy.test.ts`) · Help Desk + every dialog one
> type step larger `components/system/help-desk.tsx`, `components/ui/dialog.tsx` (`tests/typography-scale.test.ts`) · IST
> expiry stamp + "Pulls missed since" line `components/import/broker-connect.tsx` (`tests/broker-connect-copy.test.ts`) · Dhan
> catch-up pull `GET /v2/trades/{from}/{to}/{page}` since `lastPullAt`, 90-day / 50-page caps, today stays `/positions`
> `lib/import/api/dhan.ts`, `lib/jobs/auto-pull.ts`, `app/api/import/broker/route.ts` (`tests/dhan-api.test.ts`,
> `tests/auto-pull.test.ts`) · 409 on the same broker client in a second account `lib/import/broker-identity.ts`
> (`tests/broker-identity.test.ts`, `tests/broker-route-hardening.test.ts`) · Data Quality cross-account duplicate connections +
> trade groups with a "Remove the copy" button + confirm `lib/analytics/data-quality.ts`, `app/data-quality/actions.ts`,
> `components/quality/duplicate-fix.tsx` (`tests/data-quality.test.ts`) · **FIFO auto-close at import** — money path —
> `lib/import/close-open-lots.ts`, `lib/import/commit.ts` (`tests/auto-close-fifo.test.ts`, 15 tests at `265d684` = 4 planner + 11 across
> six scenario blocks; the dedup-guard-order mutant was run once at build time, not pinned) ·
> `/risk` "spot?" chip → editor via `POST /api/risk/spot` (`app/api/risk/spot/route.ts`) + EOD-close fallback, pure helpers in
> `lib/risk/spot-ref.ts` (`tests/spot-mark.test.ts`) · **new repo-wide guard `tests/client-value-imports.test.ts`** — a server
> module may import only component names from a `"use client"` module (Next stubs value imports to THROW at request time; vitest
> and `next build` cannot see it) · sign rule `lib/format.ts` `signOf`/`signedPct`/`formatSignedPair` (`tests/risk-signs.test.ts`)
> · seam file `tests/seams-v43.test.ts` (23). **No migration in wave 1.** `package-lock.json` untouched.
>
> **Why the version is 4.3.0, not 4.2.1:** the owner's Option Strategies ruling (a user-selected shelf persisted in a settings
> column = migration 0071) makes the release a minor by his own scope ruling. **Wave 2 is BUILT** (paragraph above): the 40-shape
> data-driven catalogue, the shelf/picker with undo/redo/restore, the Options Help Desk (FREE, highlighted; the rest PRO), the
> SEBI loss-study disclosure, the underlying leg read-only, the sign sites — research pack
> `VYUHA/LIVE-DESK-RESEARCH/13-OPTION-STRATEGY-CATALOGUE.md`, rulings in 06-ANSWERS "v4.3.0 rulings — Option Strategies
> catalogue" + "v4.3.0 wave-2 pre-build rulings". **Owed before the tag:** the six-dimension audit + skeptic over wave 2 and its
> fix waves, the bump, the 11 release steps, the owner's laptop smoke test (catch-up pull over the 5 Sept gap, duplicate removal,
> the Data Quality close of the stale Dhan rows — auto-close is OFF in 4.3.0 by the 2026-09-11 ruling — the spot chip, the strategy screen with his own option book, both feeds). Every deviation a
> builder took is in `docs/DECISIONS.md` "2026-09-09 — v4.3.0 wave 1", "2026-09-10 — v4.3.0 audit round 1", "… audit round 2"
> and "… wave 2"; the next session starts from `NEXT-SESSION-CONTINUATION.md` §0.

## 2-published. v4.2.0 PUBLISHED 2026-09-09 01:48 IST (tag `v4.2.0` = `9da7bc8` → `b488dde`; CI 34267807794 6/6; release run 34268619222 3/3; deep verify 3/3; `releases/latest` → v4.2.0; installed off the build machine, both feeds smoke-tested; WDSI submitted; winget HELD by #421585) — HISTORY: it was the live release until v4.3.0; §0 names the current one

> **v4.2.0 is PUBLISHED.** The owner published the draft at **2026-09-08T20:18:15Z = 2026-09-09 01:48 IST** (`gh release view
> v4.2.0` → `isDraft` false, 9 assets); `releases/latest` resolves to **v4.2.0** and its `latest.json` serves 4.2.0 for **six
> platforms** (darwin-aarch64 and `-app`, darwin-x86_64 and `-app`, windows-x86_64 and `-nsis`). He installed
> `Vyuha_4.2.0_x64-setup.exe` on a **non-build laptop** and smoke-tested **both feeds** — Upstox and Angel One, with his own keys
> (a session never receives keys) — and the **WDSI form is submitted**. **Two SHA-256 values, two destinations:** the client ZIP `release-packages/Vyuha_4.2.0_Client_Package.zip`
> (36,403,642 B, 13 files) carries the LOCAL installer, `28345AC3E22F8366E2600B6A4041A529291BD2DEEE3FFD0AFD19979F76FB84DA` →
> **WDSI**; the CI-built release asset is `eef3f18bdaaa02a1619d74dc2f9f647be02919b9a6ff3fd14480d58f4f9ed7ad` → the **winget**
> manifest at `release-packages/winget/4.2.0` (validated; submission HELD while microsoft/winget-pkgs #421585 is open).
> Detail: `docs/DECISIONS.md` 2026-09-09 "v4.2.0 tagged on `b488dde`".
>
> **Next:** the owner's application fixes (list not yet given — ask first), then §3 Positions tab or the deferred fleet-tune. — ⛔ DONE: the six-item list came 2026-09-09 and became v4.3.0 wave 1 (§2 above); what is next now lives in §0.
>
> **The audit and bump history (kept for the record).** Wave commit `c817b15` on `92c48cc` → STATE fix `3a3e026` (CI 34125653384 6/6) → fix wave 1
> **`8ae5dea`** (CI 34137371450 6/6; 16 items: A-1 derivative rows never read the underlying's cash mark, A-2 one live-feed
> instance per process, blocked consent reaches the screen, "Import → Connect broker", guard allowlists) → fix wave 2
> **`99aa027`** (CI 34148759788 6/6; 13 + 3 seam items: `storedMarkFor()` on /risk, the performance report and the breach scan;
> a release flag outranks a stored consent; the card folds the POST verdict; consent copy says what a derivative row shows;
> "scrips" not "positions") → fix wave 3 **`2bacf06`** (CI 34153510561 6/6; 11 + 1 seam items: the futures SETTLEMENT
> reference is the underlying's cash mark with null = unknown; refused Angel One logins stop after three; the sheet names four
> credentials, four sign-in triggers and the cap; "or a dash"; guard scans match five read shapes) → fix wave 4 **`3b478ea`**
> (CI: see DECISIONS 2026-09-08 "round-4 audit"; 10 + 1 seam items: a SHORT future's exit STT is ₹0 and its `sttJump` the whole
> physical STT; a second Angel One ceiling — three consecutive session-invalidations with no priced answer, then stop; the capped
> sentence says "refused" or "could not reach"; the sheet, PRIVACY, help, READMEs, `egressDescription` and the card blurb name the
> FIFTH sign-in trigger (account switch); the Funds tile counts only take-delivery unknowns; the footer renders 0.15% from the
> constant; the / and /risk breach banners are scoped to the selected account (EOD job unscoped, by ruling); the consent accept
> paths store before they re-ask; README screens 46 → 49 disk-gated) → fix wave 4b **`dd729ed`** (one CRLF-tolerant pin;
> **CI 34160531101 SUCCESS 6/6**) → docs-only `be6b9eb` → **round-5 audit over `2bacf06..dd729ed`: 111 candidates → 7 confirmed
> → 7 after the skeptic** (money 0, schema 0, security 2, ui 2, test 0, docs 3) → **fix wave 5** (this commit; 7 + 1 seam items:
> the C-1 counter resets only on a poll that invalidated nothing — a lookup 401 beside a priced row no longer re-sends the
> credential every poll; the feed memo key is PER PROVIDER, so the OpenAlgo switch, the slider and the other broker's consent no
> longer rebuild a live Angel One instance (undisclosed sign-in + both ceilings cleared) and OpenAlgo/broker keys never merge or
> collide; the card re-asks the route after a refused write; the breach notification record is per account
> (`vyuha-breach-last-notified:<id>`); the first-cap clause says "or relaunch Vyuha" on every surface and in both capped
> constants; three older tests that pinned the pre-S-2 key shape moved to the ruled one). **Fix wave 5 = `64bd2a1`; CI
> 34231889936 SUCCESS 6/6** → docs-only `bd967fb` → **round-6 audit over `be6b9eb..64bd2a1`: 137 candidates → 3 confirmed → 2
> after the skeptic** (money 0, schema 0, security 0, ui 0; test 1 — a flake whose mechanism was a one-millisecond pacing hole;
> docs 2 — STATE/DECISIONS prose, fixed in the record commit) → **fix wave 6 `1a3a833`** (CI 34238099682 SUCCESS 6/6: the Angel One
> pacing slot re-reads the clock after each sleep, bounded by `PACING_RECHECKS = 4`; the lookup+quote double increment PINNED; the
> feed card's `post()` catches a rejected fetch and returns the route's refusal shape so the existing branch recovers; gate
> 361 / 7,019 / 35) → **round 7 (scoped: money 0, ui 2, test 2 → 4 → 4)** → **fix wave 7 `9582d2f`** (the refusal branch adopts the
> server's stored pick via exported `reconcilePick()`; `saveSeconds()` reverts the slider on refusal; exact-gap and stalled-clock
> pacing pins; `PACING_RECHECKS` exported; CI 34243191231 attempt 1 = 5/6 — macOS Playwright timed out in
> `e2e/z-challan-ledger.spec.ts:203`, a spec outside the diff, Ubuntu 93/93 — **attempt 2 SUCCESS 6/6**, cold-runner flake; detail in
> `docs/DECISIONS.md` "v4.2 round-6 audit") → **round 8 (scoped: ui 2, test 1 → 3 → 3)** — U-3 the refusal
> re-ask runs with the radios enabled, so a later click can be overwritten by the stale answer (functional `setProvider` guard);
> U-4 an earlier failed interval save can revert a later landed one (functional `setSeconds` guard); T-8 the stalled-clock test
> would redden the gate blaming its own fixture on an unbounded loop (fixture throws after a literal 8 sleeps) — all three landed
> in **fix wave 8 `5bc4f8f`** (4 files, +57/−11, one Opus builder; CI 34247891366 attempt 1 = 5/6 on a Windows
> `tests/backup-roundtrip.test.ts` cold-runner timeout outside the diff, **attempt 2 SUCCESS 6/6**) → **round 9 (scoped: ui 0,
> test 1 → 3 → 1 after the skeptic)** — F1, the U-4 pin loosened to a `[\s\S]*?` bridge, so a mutant hoisting BOTH the revert and
> the toast out of the refusal branch passed every pin → **fix wave 9 `abbdfd4`** (3 files, +5/−4, landed by the orchestrator: the
> tight `setSeconds` anchor plus two comment corrections; CI 34251068803) → **round 10 (one scoped test-integrity auditor:
> 12 → 0)** → **bump 4.2.0 `0597b32`** (CI 34252796530 SUCCESS 6/6 attempt 1) → **re-date `b488dde`** (the CHANGELOG 4.2.0
> section carries the actual tag day 2026-09-09, owner ruling; `CHANGELOG.md:3` only, numstat 1 1; CHANGELOG is not an input to
> `desktop:build`, so the installer was NOT rebuilt) → **TAG `v4.2.0` = `9da7bc8` → `b488dde`**. Gate on the fix-wave-9 tree: **`npm run verify` EXIT 0
> — 361 files / 7,031 passed / 35 skipped, `next build` compiled 13.4 s**; README counts say 7031 / 361 / 49 screens; seam files
> `tests/seams-v42{,-fix,-fix2,-fix3,-fix4,-fix5}.test.ts` (35 + 20 + 20 + 16 + 11 + 12 tests). Rulings: `06-ANSWERS.md` "v4.2
> fix-wave rulings" (A-1, A-2, A-11, B-7, C-1, C-2, C-11), "v4.2 round-4 rulings" (M-1, C-1, P-3, D-1, breach scope, D-2, wave
> shape + session decisions) and **"v4.2 round-5 rulings"** (S-1, S-2 + the owner's no-collision addition, U-1/U-2, D-1, wave
> shape); measurements: `docs/DECISIONS.md` 2026-09-07/08 entries "v4.2 wave audit", "v4.2 fix-wave audit", "v4.2 fix wave 3",
> "v4.2 round-4 audit", "v4.2 round-5 audit", **"v4.2 round-6 audit"** (rounds 6–8 and waves 6–7 in one entry) and **"v4.2 fix
> wave 8 `5bc4f8f` → round 9 → fix wave 9 `abbdfd4` → round 10"**; rulings for rounds 6–10: `06-ANSWERS.md` "v4.2 round-6
> rulings", "round-7 rulings", "round-8 rulings", "v4.2 round-9 session rulings". Known-open, recorded, NOT blockers
> (the round-6/7/8 items are listed in that DECISIONS entry): performance-page short-side sign (pre-existing);
> a hand-edited non-statutory `stt_side` of `both` for `future` would diverge `charges.ts` from `exitStt` (M-1 limitation);
> `runAutoMtm().breaches` is serialised by `/api/mtm/auto` and read by nobody; `PLANNED_NOTES.angelone` names a constant but is
> unreachable for a live desk; `egressDescription` has no renderer; the generic account-isolation resolution scan still
> matches prose for tables other than `broker_connections`; S-1's precondition (Angel One answering 401 on the lookup surface
> while pricing quotes) is evidenced nowhere in the repo — the fix bounds it if it ever occurs; `resolveLiveFeed()`'s
> `blockedReason` can only speak about consent, so the card's block never names a missing connection (the toast does); an
> upgraded install's un-suffixed breach-notification record is orphaned (one notification per account, once, after this build).
>
> **The original wave (kept for the record):** wave commit `c817b15` on `92c48cc` (CI 34124736781 was 4/6 on one STATE-heading pin,
> fixed by the one-line `3a3e026`, CI 34125653384 SUCCESS 6/6). The wave carries: the **Upstox** quote adapter
> (`lib/quotes/upstox.ts`, reuses the stored Analytics token — `requiresDailyAuth: false`, one `/v3/market-quote/ltp`
> call per 1–5 s sweep for ≤500 keys, `/ohlc` at most once a minute, `health()` makes no request) and the
> **Angel One** adapter (`lib/quotes/angelone.ts` + `angelone-tokens.ts`: unattended 05:00-IST re-login via the
> enrolled TOTP secret, OHLC-mode batches of 50 paced at 1 req/s, cadence tiers ≤50 → 3 s / 51–200 → 5 s /
> 201–500 → 10 s with the reason on screen, tokens resolved lazily through `searchScrip` on the login host and
> cached in `angelone_instrument_tokens`, migration **0070**; a surface pin refuses any order call). **Both ON**
> (`UPSTOX_FEED_ENABLED`, `ANGELONE_FEED_ENABLED` in `lib/quotes/types.ts`), each behind its own consent sheet
> (`lib/domain/live-feed-disclosure.ts`, versions "1"), acknowledged into ONE column `settings.live_feed_ack_json`
> (migration **0069**, redacted from backups). **Equities only** — derivative rows carry "Not priced by this
> feed" (owner rulings 4.2-7/4.2-8; M1 contract-keyed marks deferred). **PRIVACY #3 gains exactly one host,
> `api.upstox.com`** (Angel One's host was already the login host). **NSE holiday calendar (F1):**
> `lib/data/nse-holidays.json` (19 trading rows for 2026 from Sentinel's NSE-verified file, no clearing rows),
> `isExchangeHoliday`/`isTradingDayIst` in `lib/domain/trading-day.ts`, a year-guard test that reddens when the
> list is behind the calendar; the desk clock, the persist-mark door ("holiday" refusal), the stream window and
> the 15:31 reopen all consult it; `OPENALGO_DISCLOSURE_VERSION` "2" → "3" because item 6 stopped being true.
> `lib/analytics/data-quality.ts` no longer counts open derivatives as unmarked. Gate on the wave tree:
> **`npm run verify` EXIT 0 — 352 files / 6,726 passed / 35 skipped, `next build` compiled**; `e2e/z-live-desk.spec.ts`
> 9/9; `tests/seams-v42.test.ts` 33 tests (one confirmed seam defect, the holiday-blind stream window, fixed in
> the wave). `package-lock.json` untouched; no dependency change. Rulings: `VYUHA/LIVE-DESK-RESEARCH/06-ANSWERS.md`
> "v4.2 build-session rulings"; measurements: `docs/DECISIONS.md` 2026-09-07 "v4.2 wave"; session record:
> `VYUHA/LIVE-DESK-RESEARCH/09-BUILD-LEDGER.md`. **The path that was then planned — round-4 audit over
> `99aa027..2bacf06` → fix waves → bump 4.2.0 → the 11 release steps — is now WALKED to the tag**; what remains is the owner's
> Publish, install and smoke test, then the PUBLISHED commit.

## 2-hist. v4.1.0 PUBLISHED 2026-09-07 15:30 IST (tag `v4.1.0` = `c39675c`; CI 6/6 = 34102623205; release run 34103493298 3/3 on attempt 2; deep verify 3/3; `releases/latest` → v4.1.0, updater serves 4.1.0 for six platforms; installed off the build machine — owner: "working fine") · v4.0.0 PUBLISHED 2026-09-06 13:46 IST

> **v4.1.0 IS PUBLISHED** (2026-09-07T10:00:03Z = 15:30 IST) and installed on a non-build machine by the owner;
> WDSI form handed over (client-ZIP sha), winget submission is the owner's once he chooses. Nothing is owed on
> 4.1. Tag `v4.1.0` (annotated) =
> `c39675c`, the bump commit, on which CI 34102623205 was 6/6. Release run 34103493298: attempt 1 lost the
> Windows job to a 10 s `beforeAll` hook timeout in `tests/seams-v41-fix2.test.ts` (`openTempDb` with seed on a
> cold runner — the same sha's CI Windows job was green), `gh run rerun --failed` attempt 2 green; nine assets on
> the draft, `latest.json` 4.1.0 with both Windows entries; `release:verify v4.1.0 -- --deep` 3/3 on key
> `4FF85F3BBE1DA21D`. Client ZIP `release-packages/Vyuha_4.1.0_Client_Package.zip` (13 files, NOTICES inside);
> its installer SHA-256 `1DA14CBE…0FBBA7` is the WDSI sha; the PUBLISHED asset SHA-256 `7ABAB234…C29764` is in
> the winget manifest at `release-packages/winget/4.1.0`. Local build proof: `BUILD_ID` 2026-09-07T14:21:05,
> bundle carries "Locked in at stop", local `.sig` key id `4FF85F3BBE1DA21D`. The follow-up landed the same
> afternoon: `vitest.config.ts` `hookTimeout: 30_000`, proved red-on-revert with a 14 s probe, gate unchanged at
> 341 / 6,400 / 35 (DECISIONS 2026-09-07). **winget for 4.1.0 is NOT submitted, by the standing rule** — #421585
> (the 2.99.99 first submission) is still open since 2026-08-20; the validated manifest waits at
> `release-packages/winget/4.1.0`. **Next: v4.2 (Upstox + Angel One quote adapters)** — six
> owner rulings recorded 2026-09-07 in `VYUHA/LIVE-DESK-RESEARCH/06-ANSWERS.md` "v4.2 pre-build rulings"; two
> owner inputs gate any Angel One code (the home-connection `/quote` test and the SmartAPI terms read). Base
> commit `6631d21`; on top of it `66aa319` (the
> wave), `4b55620` (the fix wave), `65dd329` (fix wave 2), `1ec6de1` (fix wave 3), `fe04728` (3b),
> `6c4713a` (3c), `2b3cbfa` (3d) and `0c60a1b` (3e — CI SUCCESS 34057976530, all six jobs). The bump
> commit on top of `0c60a1b` (2026-09-07) sets **4.1.0** in `package.json`, `tauri.conf.json`,
> `Cargo.toml`, `Cargo.lock` (`cargo update -p vyuha --offline`, numstat 1 1) and the sidebar footer
> (`v4.1`); `package-lock.json` root fields were edited BY HAND (numstat 2 2): **4.1 adds, removes and
> upgrades no dependency.** One migration, **0068** (`instruments.results_date`, nullable TEXT,
> hand-written with a `drizzle/meta/_journal.json` entry).
>
> **What 4.1.0 ships, and the file that makes each true:**
> - **The OpenAlgo live price feed is ON.** `OPENALGO_FEED_ENABLED = true` (`lib/quotes/types.ts`) —
>   the one release switch; the adapter, capability block, tests and migration 0067 all shipped in
>   4.0 and were only withheld. Settings → Live feed offers **three** sources (end-of-day bhavcopy,
>   a typed mark, the OpenAlgo bridge on the user's own machine) with the 1–5 s refresh slider and
>   the daily re-sign-in note — attributed to **the broker**, no regulator named
>   (`LIVE_FEED_COPY.dailyReauth`, `components/settings/live-feed-card.tsx`). Selectability is not
>   consent: `selectProviderId()` re-checks the acknowledgement and `/api/live/feed` answers 403.
> - **The poll:** `/api/v1/multiquotes` on the user's own bridge (`127.0.0.1:5000` by default), body =
>   API key + the trading symbols and exchanges of the OPEN positions of the selected account, capped
>   at 500, and nothing else; `/funds` on **every** connection check and on **every** desk open or
>   stream reconnect (same host, same key, nothing further sent or kept — which is why the disclosure
>   version stays `"2"`); interval clamped 1–5 s and
>   ceilinged at 10 req/s; starts and stops with the desk. **No new network host.** Ticks are never
>   written — `lib/quotes/persist-mark.ts` writes **one mark per position per IST day** into
>   `mtm_prices`, idempotent twice over.
> - **The desk CONSUMES the stream (fix wave).** `/live` opens `/api/live/stream` when the effective
>   provider streams and refreshes the on-screen marks at the 1–5 s interval, closing on unmount and
>   on a hidden tab. Until this wave the route had no client at all and the slider changed nothing
>   observable. The close-of-session mark is now written automatically once after 15:30 IST through
>   the existing `shouldPersistMark()`, and **fix wave 2 gives it a trigger**: the desk reconnects
>   its stream once **at 15:31 IST** while it is open and the connect door writes the mark, or it is
>   written the next time the desk opens that day. Already-marked is decided **per symbol per IST
>   day**, so a second account's open positions get their own mark on the same day.
>   **"Save today's mark" waives the CLOCK only** — it no longer
>   waives the **weekend** refusal, which used to stamp Friday's price under Saturday's date.
>   The refusal is the weekend and only the weekend: **there is no exchange-holiday model in 4.1**
>   (a holiday calendar is a 4.2 candidate), so every doc says "weekend", not "non-trading day".
>   When the bridge is selected but unreachable or keyless, `/live` shows the Q24 **"Connect your
>   feed — 20 seconds"** prompt **once per IST day**, keyed to the day and not to the visit.
> - **Disclosure v2.** `OPENALGO_DISCLOSURE_VERSION = "2"` + `OPENALGO_FEED_ITEMS`
>   (`lib/domain/openalgo-disclosure.ts`), rendered under its own heading by
>   `components/system/openalgo-dialog.tsx`; `isAckCurrent()` compares with `===`, so **every install
>   re-acknowledges** before the pull or the feed runs. `docs/client/PRIVACY.md` item 3 is **widened,
>   not joined by a fifth** — same host, wider purpose — so "Exactly four kinds" and "There is no
>   fifth thing" stay literally true (pinned by `tests/positioning-copy.test.ts`). Help for /live and
>   for Settings names the three sources.
> - **Sizing Lab:** a **Turtle unit (N) ⇄ Varsity (% volatility)** switch INSIDE the Volatility ·
>   Turtle unit tab prints the sibling variant's size and formula beside the primary, each panel
>   labelled by variant. **Seven tabs and every `?method=` deep link unchanged.** The copy defect is
>   fixed in the same wave: the `pct-volatility` description and the `sizePctVolatility` header both
>   said Varsity returns the LARGER quantity ("around twice"), which is false at the Lab's own
>   opening sample (0.25% against a 1% unit → a **quarter**); both now state the true ratio
>   `riskPpm ÷ unitRiskPpm`, pinned by `tests/sizing-lab-copy.test.ts`.
> - **Market Atlas → Sectors:** beside each bundled classification map's as-of date, the **sha256 of
>   that map's canonical JSON, as the app loaded it — NOT of the file on disk** (Q52).
>   `digestMap()` in `lib/queries/atlas.ts` hashes `JSON.stringify(json)` over the imported object;
>   the file's own bytes hash differently (sector-map.json: canonical `8fcde8d7ba6b…` vs file
>   `24ce536bd3db…`), so a buyer running `sha256sum` on the file reads a different figure and must
>   not read that as tamper. `sector-map.json` and `nse-index-map.json`, hashed server-side once per
>   process, 12 hex on screen and the full 64 in the title, which states the distinction.
> - **`results_date` (Q-9, migration 0068):** a **Results dates** editor card on `/instruments`
>   (rows that already carry a date, a search box for the rest, 100 rendered at a time with the
>   shortfall stated); a **free** "Results in N days / today / tomorrow" chip on the `/live` row and
>   in the detail pane; past dates render nothing on the row. **User-entered — no calendar is
>   bundled and no host is contacted.**
> - **Portfolio heat (Pro) also prints "Locked in at stop ₹X"** — `lockedInProfitP`, computed in
>   `lib/live/heat.ts` since 4.0 and rendered nowhere until now. Stated on its own line, never netted
>   into heat.
> - **`/live` browser harness:** the free-licence payload test runs on a **seeded free context** (an
>   expired trial) instead of skipping, and `j`/`k` geometry is covered on the **windowed** path
>   (≥ 40 rows) as well as the short one.
>
> **NOT in 4.1, and the docs say so:** Telegram stop/target alerts are **cut** — their own release
> after 4.2, and "alerts" stays out of Pro copy; no `openalgo-charts` pilot; no journal-derived
> Kelly; no size-index lists; **Upstox and Angel One price feeds are 4.2**.
>
> **VERIFY (2026-09-07, the v4.1.0 BUMP tree on `0c60a1b`): `npm run verify` EXIT 0 — typecheck clean, lint 0 errors (1 pre-existing `react-hooks/incompatible-library` warning on the desk virtualiser), vitest 341 files / 6,400 passed / 35 skipped (6,435), `next build` compiled in 11.3 s; `npm ls esbuild` resolves; `package-lock.json` numstat 2 2. The FIRST gate on the bump tree was RED on four doc guards (`client-docs-version` ×2, `readme-claims` first-quote, `live-feed-copy` Q60 on the landing hero) — all four were the bump's own docs and were fixed before this run (DECISIONS 2026-09-07). Playwright on the fix-wave-3 tree: `e2e/z-live-desk.spec.ts` 9 passed (`components/live/**` unchanged since). Earlier gates: fix wave 3d/3e (`2b3cbfa`, `0c60a1b` — CI SUCCESS 34057976530) 341 / 6,400 / 35; fix wave 3c (`6c4713a`) 341 / 6,399 / 35; fix wave 3b (`fe04728`, CI 34056113744) 341 / 6,392 / 35; fix wave 3 (`1ec6de1`, CI SUCCESS 34054833245) 341 / 6,381 / 35; fix wave 2 (`65dd329`, CI SUCCESS 34051766379) 339 / 6,334 / 35; fix wave (`4b55620`, CI SUCCESS) 337 / 6,273 / 35; wave (`66aa319`, CI 6/6) 334 / 6,177 / 35. README counts 6400 / 341 / 93 flows in 29 specs, all re-measured on this tree (`find tests -name "*.test.ts" | wc -l` = 341: fix wave 3 added `tests/typed-mark-day-row.test.ts` and `tests/seams-v41-fix3.test.ts`).**

## 2-hist. v4.0.0 PUBLISHED 2026-09-06 13:46 IST (tag `v4.0.0` = `4d4aec3`; CI 6/6; release 3/3; deep verify 3/3; installed off the build machine; WDSI submitted) · v3.9.1 PUBLISHED the same minute (tag `0e18b1d`; installed; WDSI submitted)

> **v4.0.0 is PUBLISHED (2026-09-06 13:46 IST, `https://github.com/Thejesh-k463/VYUHA-LOG/releases/tag/v4.0.0`), installed on a non-build machine (owner-confirmed working), WDSI submitted. Nothing is owed on this release.**
> Tag `v4.0.0` = `4d4aec3` (main: merge `98eaa63` → bump `16b1ec1` → audit fix wave `5938aa6` →
> re-audit fix wave `aba43f5` → wave 3 `4158f6c` → docs `4d4aec3`). Gate on the tagged tree: EXIT 0,
> 328 files / 6,057 passed / 35 skipped, `next build` compiled. CI run `34018506732` on `4d4aec3`:
> **6/6** (check, windows-gate, e2e ubuntu + macOS, desktop-bundle-macos, load). Release run
> `34018887649`: **3/3 first attempt** (Windows x64, macOS Intel, macOS Apple silicon); draft holds
> 9 assets incl. `latest.json`. `npm run release:verify v4.0.0 -- --deep`: **EXIT 0, 3 signatures
> verified over the published bytes, key id `4FF85F3BBE1DA21D`, "Safe to publish"**. Local build:
> `BUILD_ID` mtime 12:43:51 IST (this build), bundle contains "Sizing Lab"; installer `.sig` decodes
> to alg ED / key id `4FF85F3BBE1DA21D`. Lockfile: `npm ci` clean, `npm ls esbuild` no problems,
> `git diff --numstat e839502 -- package-lock.json` = `2 2`.
> **Client ZIP:** `release-packages/Vyuha_4.0.0_Client_Package.zip` (36,629,527 B, 13 entries incl.
> `THIRD-PARTY-NOTICES.txt` with the TradingView notice; also in the installer payload —
> `nsis/x64/installer.nsi:6693`). Installer SHA-256 (the **WDSI** one):
> `CF5E2D533D29D79B11A1C1D610FA4AEA789E1CE97EEDB171BDED890420033BA4` (35,513,081 B).
> **Published asset** `Vyuha_4.0.0_x64-setup.exe`: SHA-256
> `4F2FF71514A17FA3B2DE52EBC990DF7647678E05E04E7C31E45F10B1DF4AFA05` (35,492,819 B) — the winget
> sha; manifests at `release-packages/winget/4.0.0/` (three YAMLs). Revocation list: NOT run (no
> keys revoked; a non-prerelease would steal `releases/latest`).
> **Owner actions DONE 2026-09-06:** both drafts published (v3.9.1 13:45 IST, v4.0.0 13:46 IST),
> each installed off the build machine and working, WDSI submitted for both.
> **Audit trail:** three audits + three skeptic passes over the three fix waves — 33 → 17 → 6 → 3
> findings, every survivor fixed with a red-on-revert test; see `docs/DECISIONS.md` 2026-09-06.


> **v3.9.1 is PUBLISHED (2026-09-06 13:45 IST), installed off the build machine, WDSI submitted — owner-confirmed.** Tag `v3.9.1` = `0e18b1d`
> pushed 2026-09-06; CI run `33986790273` 6/6; release run `33987227426` 3/3 (after one re-run of
> the macOS Apple-silicon DMG job); `npm run release:verify v3.9.1 -- --deep` 3/3 over the
> PUBLISHED bytes, key id `4FF85F3BBE1DA21D`; client ZIP and winget manifests built; WDSI details
> handed over. **Three owner actions are open: publish the draft, install it on a non-build
> machine, submit WDSI.** Detail in **v3.9.1 RELEASE — the evidence** below.
>
> **v4.0.0 "Live Desk" is IN RELEASE** on the same day: `live-desk` merged to `main` at `98eaa63`,
> the 4.0.0 version bump applied (the gate was coord-denied at bump time, so bump preceded gate),
> and **`npm run verify` has since RUN GREEN on `5938aa6`: EXIT 0, 328 files / 6,025 passed /
> 35 skipped, `next build` compiled.** **CI is a separate fact and it was RED:** run
> `33994272205` on `5938aa6` failed on the `sizing-lab-page` timezone test and the
> `z-sidebar-fold` e2e spec; the fix wave for both is in flight, and the tag waits on a green CI
> run, not only on the local gate. See **v4.0.0 IN RELEASE** below.

### v3.9.0 — PUBLISHED 2026-09-05, the previous release (record kept)

**Status:** the release bump is `e5ea549`; `main` has since moved to `28d6655` — see **Since the
release** below. The tag and the published artefacts are untouched. Waves W0–W4 done and pushed: W1 engine
`fb0e215`, W2 pagination `b929577`, W3 UI `c04e1ad`, audit-1 fix wave `4d9e9bd`, audit-2 fix pass
`2dc0071`, final-finder fix `fcddb22`. Version strings are **3.9.0** (package.json, lock roots by
hand, Cargo.toml, Cargo.lock via `cargo update -p vyuha --offline`, tauri.conf.json, sidebar).
Desktop build: `desktop-dist/.next/BUILD_ID` 2026-09-05 00:53, v3.9 markers in the bundle, both
artefacts signed with key id `4FF85F3BBE1DA21D` (= `tauri.conf.json` pubkey). **Done:** CI 6/6 incl. `load` on `e5ea549`; tag `v3.9.0`; release run 3/3; `release:verify --deep`
3/3 over the published bytes (key id `4FF85F3BBE1DA21D`); client ZIP built, installer SHA-256
`094949764548D46010AB9E51BEB08F9F164758F21E1A3EF1C2FD38F2327443E8`; WDSI details handed over.
**Owner confirmed 2026-09-05:** draft published, installed and working on a non-build machine, WDSI
submitted. No open release actions. Verify baseline at that release: `npm run verify` EXIT=0,
276 files / 5,243 tests (35 skipped), 2026-09-05. **Superseded as the baseline: v3.9.1 measured
282 files / 5,269 tests passed / 35 skipped (EXIT 0, 2026-09-06) — that is the number a v4.0.0 run
must not fall below. The 4.0.0 figure is 328 files / 6,057 passed / 35 skipped (EXIT 0, after re-audit fix waves 2 and 3, commit `4158f6c`); see `VERIFY:` below.**

**Since the release — on `main`, UNRELEASED, ships with whatever version comes next:** `6abbc9a`
state docs, `97b2d6d` the `.claude/` agent layer, `28d6655` the overlay entrance-keyframe fix.

That last one is a real user-visible defect **in the shipped v3.9.0 build**. `@keyframes dialog-in`
ended at `transform: translate(-50%, -50%)` — the centring idiom from when the centred dialog was
its only consumer. Tailwind v4 positions these surfaces with the STANDALONE `translate` property,
which COMPOSES with `transform` rather than being replaced by it, so the keyframe never restated the
centring: it stacked a second half-size offset onto **every** dialog, command palette, popover and
tooltip for the animation's full 220ms, then snapped back. The anchored search panel entered 190px
left of its anchor (half of `PANEL_SIZE.w`). It reddened `Playwright e2e (ubuntu-latest)` on runs
`33914442158` and `33919288828` with `Received: 189`, and read as flake only because macOS sampled
after the window and the next run went green with no panel code touched. Both halves are fixed: the
keyframe now ends at identity, and `e2e/z-search-panel.spec.ts` gained the settle poll its own
reload block already had. Two traps recorded in `docs/DECISIONS.md` 2026-09-05 — the Tailwind v4
composition rule, and that **Lightning CSS silently drops a standalone `scale:` from a keyframe**
(a first attempt shipped the pop missing, with no error).

**Verified at `28d6655`, not recalled:** `npm run verify` **EXIT=0**; **276 files / 5,243 tests
(5,208 passed, 35 skipped)** — the v3.9.0 baseline exactly, nothing shrank; built keyframe confirmed
by grepping the emitted chunk (`translateY(6px)scale(.965)` → `translateY(0)scale(1)`, both halves
survive minification); `z-search-panel.spec.ts` 1 passed locally (42.4s); **CI run `33961995503`
6/6 green**, including the `Playwright e2e (ubuntu-latest)` job that was failing. One green ubuntu
run is corroboration rather than proof (the run before the fix was green too) — what settles it is
that the 220ms window no longer exists.

**No version bump is needed for this to be correct**; a bump and a desktop release are needed only
to make it REACH installed copies. Nothing in the running app surfaces a PATCH version anyway
(AGENTS.md). It is cosmetic, carries no data risk, and belongs in the next release batch — see §8.0a.

**Next (owner directive 2026-09-05):** BEFORE v4.0, a website + web application for Vyuha so users
can choose local desktop OR the web version — research pack at
`T:/Thejesh/CLAUDE-CODE/VYUHA-WEB-PLATFORM-RESEARCH/`. v4.0's plan will be REBUILT once the owner
hands over the investor-requested features (not yet provided); split into parts if needed.

**What v3.9.0 ships (every line verified by a finder against the code):**
- **Broker Truth** (`/reports/reconcile`, Pro, nav group Import): broker ₹X · Vyuha ₹Y · Δ per FY,
  per scrip (ISIN-first, symbol fallback, match key printed), per segment, holdings, and a charges
  table (per broker, never summed; "Not compared" where the book has nothing, never ₹0). Seven
  files feed it (`RECONCILE_FEEDS`). Reasons are counted facts; an out-of-tolerance line with no
  fact lists the facts checked. Owner's a2 pair: F&O reconciles to ₹0.01.
- **Reference beside book:** a reference source imported into an account that already holds that
  broker's book trades stores figures and skips its trades (the Dhan Realised P&L was doubling the
  GTR). `broker_reference` (0062) rides backup, purge, merge, broker-remove, batch delete and the
  trash envelope (v4).
- **Seven parsers:** Paytm Realized P&L Detail, Dhan DP charges, Dhan holdings, Dhan contract note
  (PDF; fill times + instrument type applied to EXISTING trades — 57 of 58 owner contract-days
  matched, the miss named), Upstox ledger, Angel ledger, Angel P&L statement. Format-only
  fingerprints for the two files that name no broker; rival veto on filename/sheet names/banner
  only. Dhan MTF Report is a web screen with no export — not a source.
- **`/trades`:** total order `(sell_date, created_at, id)` (0063), keyset pages of 500, counts over
  the whole filtered set, "Loaded 500 of N" copy; 1,968 → ~950–1,000 ms. Batch-tie fact: 842 of 905
  owner rows share `created_at` to the second.
- **Pairing:** same-day covered short labelled only when no lot (real or seeded) could deliver;
  cross-exchange note without a split; spread → loop (190k legs). No golden pin moved.
- **Search:** floating assistant (Ctrl+Shift+K, drag, `vyuha-search-panel {v:1,x,y,open}`), ledger +
  audit in the index (0061), " · across all accounts" copy.
- **Traps recorded in DECISIONS (2026-09-04/05):** BIFF8 declares the whole sheet as its range
  (`trimSheetRanges`); an FTS5 `UNINDEXED` column enters the account-scoped registry; a
  PopoverTrigger holds a detached anchor; A7 load case and perf sweeps are machine-noise sensitive —
  a sweep is a signal only beside a same-session control of the reference commit.

**Perf record (idle machine, 25k seed, 44 routes × 3):** 947 / 932 ms overall, slowest 1,384,
`/trades` 998 / 950. Verify: 276 files / 5,208 tests; load 16/16; e2e 84 flows / 28 specs.

**Owner inputs consumed:** Paytm `.xls` P&L, both Dhan contract notes + the 15-Apr-2026 FUT note
(Downloads), usage screenshot (Fable 85% / all-models 76% at start; owner ruled: everything on
Opus, finish the build). **Owed for v4.0:** TRADE-SENTINAL sector files (three already dropped in the
CLAUDE-CODE root), the sizing-calculator spec, the owner's tweaks, the 5-index ruling.
**SUPERSEDED 2026-09-05:** credit limits reset, no governor exists — model choice per
`~/.claude/CLAUDE.md` is an accuracy rule (Opus builds, Fable orchestrates), not a spend rule.

### v3.9.1 RELEASE — the evidence (TAGGED, BUILT, DEEP-VERIFIED; draft not published)

Scope was fixed at four items (owner ruling Q5, `06-ANSWERS.md`): copy strike-out, import
hardening, licence-activation machine-id fix, and the keyframe fix that was already on `main`.
Nothing from v4.0 landed here.

**Where it stands, 2026-09-06:**

- **Tag `v3.9.1` = `0e18b1d`** (the price-fix commit), pushed.
- **CI run `33986790273` on `0e18b1d`: completed / success, 6/6.**
- **Release run `33987227426`: completed / success**, after `gh run rerun --failed` for the macOS
  Apple-silicon job, which had died in `bundle_dmg.sh` / `hdiutil` after `Vyuha.app` built — a
  packaging flake, not a code defect. All eight assets are on the release: `latest.json`, the
  Windows `.exe` + `.sig`, both DMGs, both `app.tar.gz` + `.sig`.
- **`npm run release:verify v3.9.1 -- --deep` 3/3 over the PUBLISHED bytes**, key id
  `4FF85F3BBE1DA21D` on all three signatures (release runner B, after the re-run).
- **Draft release** (draft = true, prerelease = false): while it is a draft GitHub gives it a
  placeholder URL — `https://github.com/Thejesh-k463/VYUHA-LOG/releases/tag/untagged-1c02c3ba9e08500eb310`
  — which becomes `https://github.com/Thejesh-k463/VYUHA-LOG/releases/tag/v3.9.1` the moment the
  owner publishes it.
- **Client ZIP:** `release-packages/Vyuha_3.9.1_Client_Package.zip`, 12 entries, installer SHA-256
  `83620FCF57C684861C73C018B1D5DD5C7F7F4CA9D73F9C89B71D1AB9036F88B7`, nine struck positioning
  phrases 0 hits, prices ₹7,999 / 38% correct and zero ₹9,999. **The GitHub asset is a different
  binary** — the workflow rebuilds it — SHA-256
  `45C11F3A26C7EB51C4D989B5BCB9592AC245ECA0227E752C1D8EEB4CB2BC2A92`. Both hashes are real; quote
  the one that matches the file in hand.
- **winget manifests:** `release-packages/winget/3.9.1/` (three YAMLs), written against the CI
  asset hash. Submit only AFTER the publish, and regenerate if the asset is ever re-uploaded.
- **WDSI:** details handed over (file `Vyuha_3.9.1_x64-setup.exe`, SHA-256 `83620FCF…88B7` = the
  client-ZIP installer, category "Incorrectly detected as malware/malicious", detection "N/A - no
  detection", definition version blank).

**OWNER ACTIONS STILL OPEN — the release is not finished until these three are done:**
1. **Publish the draft release.**
2. **Install from the client ZIP on a non-build machine** and confirm it runs.
3. **Submit the WDSI form** with the details above.

**Follow-up carried into the next wave:** stale ₹9,999 figures survive in `docs/owner/**`
(`CREATOR_OUTREACH.md`, `pitch-deck/deck.html`, `demo-video/02-SHOT-LIST.md`, `DOC_AUDIT.md`,
`HOW_TO_EDIT_SALES_ASSETS.md`, `LICENSE_OPERATIONS.md`) — those files are SENT to people, so they
join `tests/price-surfaces.test.ts`'s scanned surfaces rather than staying excluded as history.

**How it got there — the record at `65cec1c`, superseded by `0e18b1d` above. Read it as history,
not as the current state:**

- **Commit.** `65cec1c` "release: v3.9.1 — positioning, import hardening, licence activation
  binding", 51 files, +1,074 / −142, pushed to `origin/main`. Nothing about v3.9.1 is
  uncommitted any more; **the price-fix commit that follows this one** carries the steward's
  NO-GO fixes (below) and the state/decision updates.
- **Release gate.** `npm run verify` **EXIT 0** over the combined 3.9.1 diff — **281 files /
  5,253 tests passed, 35 skipped** (typecheck + lint + vitest + `next build`).
- **Installer.** `npm run desktop:build` completed and the artefacts were signed with key id
  `4FF85F3BBE1DA21D` (= `tauri.conf.json` pubkey). It **will be rebuilt after the price fix** —
  the bundle in `desktop-dist/` predates it and still carries the old comparison-table copy.
- **CI.** Run `33985149413` on `65cec1c` finished **5/6**. `Playwright e2e (ubuntu-latest)`
  PASSED; `Playwright e2e (macos-latest)` failed on `e2e/z-column-order.spec.ts:165` — the
  scroll-predicate wait timed out, the same macOS-only sampling class as the 3.9.0 keyframe
  investigation, with no matching ubuntu failure. A re-run is in progress; **CI must read 6/6
  before the tag**.
- **Release steward: NO-GO**, on stale pricing — the 2026-08-31 reprice (annual ₹9,999 →
  ₹7,999, anchor unchanged, so `offerPct()` derives **38%**) never reached six prose surfaces.
  Fixed in the commit that follows: `lib/domain/pricing-comparison.ts:111-112` now DERIVES the
  Vyuha row from `PRICING`; `docs/sales/landing-page.html:518,533`, `docs/client/README.md:264,331`,
  `docs/sales/brochure.html:240` ("38% OFF") and `README.md:236,237,309,459` carry the literal
  ₹7,999 / 38%; `lib/domain/pricing.ts:74,145` doc comments corrected;
  `docs/sales/landing-page.standalone.html` regenerated with `node scripts/build-landing.mjs`.
  New guard **`tests/price-surfaces.test.ts`** (16 cases) derives every allowed figure from
  `PRICING`/`offerPct()` and scans the six surfaces for any other price or savings badge —
  proven red by restoring one ₹9,999. README's counts moved to **282 files / 5,269 tests**.

- **The 11 release steps — steps 1–9 are DONE** (price fix committed as `0e18b1d`; verify EXIT 0
  at 282 files / 5,269 tests; desktop rebuilt with ₹7,999 and zero ₹9,999, `.sig` key id
  `4FF85F3BBE1DA21D`; CI 6/6; tag + release run; deep verify 3/3; winget manifests against the
  PUBLISHED-side asset hash — the script REFUSES a local hash because the workflow rebuilds the
  binary; client ZIP rebuilt; WDSI handed over). **Step 10 is the owner's** (publish +
  off-build-machine install) and **step 11** (STATE / DECISIONS / CHANGELOG commit + push) is what
  this wave writes.


### v4.0.0 "Live Desk" IN RELEASE — merged, bumped, local gate GREEN on `5938aa6`, CI red and being fixed

**Merge.** Branch `live-desk` is on `main` at **`98eaa63`**. Four build commits: `0b56f7e`
(migrations 0064/0065, `lib/live`, `lib/quotes` + SSE, `lib/risk` sizing/stops, `lib/atlas`),
`1c28907` (the backup envelope excludes the Atlas cache tables), `892b9ab` (the UI: tracker,
position chart + zone primitive, Sizing Lab, Atlas, feed card, size indices), `21cb13e` (help
entries for `/live` `/atlas` `/sizing-lab`, `todayIstIso`, the NOTICES exemption). 132 files,
+26,842 / −56 over `e839502..98eaa63`.

**What shipped**, each verified against the merged code, not recalled: `/live` free read-only
tracker (12 sortable columns, all accounts + account filter, market clock, per-row staleness chip)
with R / risk-at-stop / % of capital / heat / concentration / chart overlay as Pro; the
`ISeriesPrimitive` zone primitive on lightweight-charts **5.2.0** with **no dependency change at
all** (`package.json` and `package-lock.json` are untouched by the whole range); `/sizing-lab`
(Pro) with seven methods, deploy cap 25% on by default, the per-trade risk slider opening at 0.25%
(range 0.1–5%) and write-back behind an explicit old → new dialog; `/atlas` (Pro, locked static
preview on Free) computed from stored `price_history`, rotation labelled "current classification,
not point-in-time", UDiFF primary with `sec_bhavdata_full` fallback, user-started backfill (confirm,
progress, 1.5 s rate limit, stop-and-keep) and file drop, with PRIVACY item #2 amended to match;
the eight size indices in `lib/data/nse-index-map.json` (62 indices, 1,379 symbols);
`docs/client/THIRD-PARTY-NOTICES.txt` in the installer resources and the client ZIP; migrations
**0064–0067**; and the OpenAlgo feed adapter present but WITHHELD — `OPENALGO_FEED_ENABLED` is
`false`, `settings.live_feed_provider` ships `eod`, and a stored `openalgo` resolves back to `eod`.
A bhavcopy-priced row's chip reads "End of day · <session close>"; a row priced only from
`mtm_prices` reads "Stored mark" with no date (that table has no reliable as-of column), and a row
with only the trade's own closing price reads a bare "End of day"; the Sizing Lab
write-back stores the GLOBAL `risk_config` row, not a position.

**Version bump 4.0.0 APPLIED, and applied BEFORE the gate**: `package.json`, both
`package-lock.json` root version fields by hand, `Cargo.toml`, `Cargo.lock`,
`src-tauri/tauri.conf.json`, and the sidebar footer (`v4.0`). The gate was coord-denied at the time
— another session held the machine-wide `npm run verify` lock — so the order was inverted
deliberately and recorded in `docs/DECISIONS.md` 2026-09-06. The gate still runs, on the bumped
tree, BEFORE the tag.

**VERIFY (re-audit fix wave, 17 items): EXIT 0 — 328 files / 6,057 passed / 35 skipped, `next build` compiled, on the wave-3 tree = commit `4158f6c` (2026-09-06 ~12:45 IST; the aba43f5 tree measured 6,055). No `v4.0.0` tag exists yet; the latest tag is `v3.9.1`.** The 5938aa6 line below is the prior run and stays as history.

**VERIFY: EXIT 0 — 328 files / 6,025 passed / 35 skipped, `next build` compiled, on `5938aa6` (2026-09-06 ~03:25 IST, after the 30-finding fix wave).** Above the v3.9.1 floor of 282 files / 5,269 passed / 35 skipped. The first run on the merged tree (before the fix wave finished) was EXIT 1 on the README file-count pin only.

**CI on the same commit was RED — run `33994272205` on `5938aa6`**, and a green local gate did not
predict it: the `sizing-lab-page` test asserted a LOCAL-timezone date against a page that computes
in IST (green on an IST machine, red on the runner), and the `z-sidebar-fold` e2e spec counted the
pre-fold Positions group. Both are being fixed in the 2026-09-06 fix wave; **the tag waits on a
green CI run, not on the local gate alone.**

**Committed since:** 16b1ec1 (bump + docs waves) and the 30-finding audit fix wave (see `docs/DECISIONS.md` 2026-09-06 "v4.0.0 pre-tag audit"). The fix wave diff still owes its OWN six-dimension audit before the tag (audit skill step 4).

**The ladder after 4.0.0** (owner Q4/Q20/Q21): **4.1 = the OpenAlgo live feed**, already built and
merged, and WITHHELD from 4.0.0 by one compile-time constant — `OPENALGO_FEED_ENABLED` in
`lib/quotes/types.ts` is `false`, so the provider is out of the registry, the Settings radios do
not render it and a POST naming it is a 400. **4.1 = that constant flipped to `true` PLUS
disclosure v2** (cadence, the symbols sent, the `/funds` probe) **plus the `docs/client/PRIVACY.md`
item #3 amendment** — see `docs/DECISIONS.md` 2026-09-06 "v4.0.0 pre-tag audit", the
`OPENALGO_FEED_ENABLED` bullet. It is NOT gated on `settings.live_feed_provider`, and the v1
disclosure does not authorise it: the audit found v1 ("nothing runs on a schedule", "reads your
executed trades and nothing else") being reused to consent to a 1–5 s poll. **4.2 = native
`QuoteProvider` adapters for Upstox and Angel One** — NOT Dhan (Q21), and never NSE `quote-equity`
or Yahoo (Q22).

**The cut list — recorded so nothing is rebuilt by mistake** (owner Q3: "record perfectly what is
left"): Telegram stop/target alerts (Q18, consent + quiet hours + one per trade/kind/day); the
signed proprietary-widget feed, wave `atlas-ip-feed` (Q42b); automated cohort analytics (Q51);
Upstox + Angel One adapters (Q21); the SEBI daily re-auth attribution (Q24 — sentence softened in the fix wave, marker removed; restore only with the circular); the
`/calculator` → `/sizing-lab` cross-link; the Varsity switch inside the volatility tab (Q-6);
journal-derived Kelly inputs at ≥ 30 closed trades; `results_date` on `instruments` (Q-9); the
sha256 half of Q52 (the index map's digest beside its `asOf` in the UI); the 06a Atlas questions
(AQ1–AQ52), still unasked. The full ledger with per-wave evidence is
`T:/Thejesh/CLAUDE-CODE/VYUHA/LIVE-DESK-RESEARCH/09-BUILD-LEDGER.md`.

**Deadline (owner, Q1):** Monday 2026-09-07 for everything up to v4.2 — v3.9.1 tagged first, then
the v4.0 → v4.1 → v4.2 ladder back to back (Q2, Q4).

---

## 2-hist. v3.8.0 PUBLISHED 2026-09-04 (tag `74e8d49`; CI 6/6; verify 254 files / 4,515 tests; 3/3 signatures deep-verified; installed clean on a non-build machine; WDSI submitted; owner-confirmed 2026-09-04)

**Status:** branch `main` at `9007c2d` — the Dhan Client-ID hydration fix
(`components/import/broker-connect.tsx` + `tests/import-hydration-guard.test.ts`) is COMMITTED,
not pending. Waves 0–5 are
done; **W6 (6-finder adversarial audit) → fix wave → W6b (audit of the fix wave) → W7 (release
skill, client ZIP, WDSI) are still ahead.** Nothing is tagged, bumped or published. The spec is
`docs/V380_BUILD_PLAN.md`; the measured record is the five `docs/DECISIONS.md` entries dated
2026-09-04.

**What was built (all verified against the owner's own 29 broker exports, read in place):**
- **Paytm (WS1):** pairing on ISIN with the file's own charge signature deciding intraday vs
  delivery (`splitMixedRow`; `corroborate()` uses buy+sell as the delivery STT base). Owner's book:
  **804 → 793 positions, opening sells 72 → 38** (= the SME IPO allotments), charges conserved to
  the paisa (Σ 1,249,096.80 vs the file's .81). The "already counted in Net P&L" banner is gone.
  Import summary warns on opening-sell share ≥ 10% and on relabelled securities. **Migration 0059**
  re-keys Paytm dedup hashes on ISIN (marker table + TS post-migrate `runDataFixes`, the repo's
  first data-fix mechanism). **Broker-scoped "Remove a broker's imported rows"** on the import page
  (trash format v3, restorable under original ids, ledger/IPO rows unlinked never deleted).
- **Dhan connect (WS3):** Client-ID box no longer blocks a re-save (server keeps the stored key);
  retry-on-401 with one re-mint (overwrite-on-mint); unreadable enrolment surfaced; mode pill on
  every connection + one-time expiry pop-up; All-accounts save names its account (no default pick).
- **Parsers:** Dhan GTR now parses the 2026 `dd-mm-yyyy HH:MM` grammar — **it had been importing
  ZERO rows at a 0.98 score**; the golden harness caught it on its first run. New: Dhan Realised
  P&L (`.xls`, segment reference), Dhan P&L `.xlsx`, Dhan Ledger + Dividend as cash sources, Angel
  One `Trades_History`; `zerodha` needs a Zerodha fingerprint. Decode memoised per `ParseContext`.
- **Symbols (WS4):** snapshot 5,691 ISINs with name/board/BSE code/series (427 KB raw / 135 KB gz);
  BSE-code lookup keyed on the code; SME importer fixed; **4-level NSE sector taxonomy for 2,229
  ISINs** (`lib/data/sector-map.json`, confidence tiers shown on the risk cockpit) — DATA LAYER
  ONLY, analytics are v4.0. MARC ≠ TECHNOCRAT (the plan had them equal).
- **Sessions (WS5):** pre-open band 09:00–09:15 (names the fill); session review reports untimed
  coverage.
- **Search v1 (WS7):** Ctrl+K over trades (FTS5 trigram, **migration 0060**: view-backed
  external-content table, BEFORE triggers, ids-only contract), symbols, playbooks, instruments,
  sessions, challans, help, screens; gated screens locked never hidden; previous-search and
  back-to-page controls, neither via `router.back()`. 25k book: FTS p95 15 ms. Deep links
  `/trades?…` persist and honour `basis=unknown` / every `view=`.
- **Installer (WS6):** `NSIS_HOOK_PREUNINSTALL` names journal + licence, copies to
  `Documents\Vyuha-backup-<date>`, Cancel = exit 1. **The v3.7.1 → v3.8.0 upgrade still runs the
  unguarded v3.7.1 uninstaller once — the release note and client README both say "leave the box
  unticked".** Three doc claims fixed; `tests/uninstall-claims.test.ts` guards them.
- **WS8:** audit-log key-set guard (one real asymmetry found: `upsertChallan`); `getWriteAccountId`
  refuses explicit and implied 0; one IST `today` — 11 ruled consumers + 41 UI sites migrated, the
  owner's book priced identically before/after; one site left for the fix wave
  (`trades-client.tsx:92`).
- **Gates:** golden-book harness over 27 redacted real exports (exact shapes; a 0/0/0 row is a
  stop-ship); dedicated `load` CI job (required green). Egress unchanged — the same four kinds
  PRIVACY.md lists; Search and remove are same-origin.

**Measured baseline (W0):** verify EXIT 0 at 211 files / 3,434 tests; perf sweep 43 routes × 3,
median 949 ms, `/trades` 2041/2391 the only breach (pre-existing, out of scope). Post-build test
counts ARE stated in one place — README.md carries a 4,247-test figure — so that figure is a
claim under audit like any other; W7 re-measures it against a full `npm run verify` and corrects
it there.

**Not in v3.8 → v3.9 "Trust the numbers":** Paytm P&L parser; DP charges / holdings / Upstox +
Angel ledgers / Angel P&L statement; reconciliation screen; MTF Report + Contract Note; `/trades`
pagination; short-sell modelling. **v4.0:** sector analytics + Live Desk (see §8.0).

---

## 2-hist. verified 2026-09-03 (v3.7.1 PUBLISHED, mirrored, installed clean on a non-build machine)

**v3.7.1 "Review & Discipline" IS LIVE (owner-confirmed 2026-09-03):** published, `releases/latest`
moved to v3.7.1, mirror pushed, and installed clean on a non-build machine and working.
`revocations` re-checked and still `prerelease=true`, untouched.

**⚠ v3.7.0 WAS CUT, TAGGED, FULLY DEEP-VERIFIED — AND SUPERSEDED UNPUBLISHED.** Its draft was
deleted without ever being published; **the `v3.7.0` tag remains for history** (both tags are on
the remote). Same handling as v3.5.0 → v3.5.1, and for the same reason: an audit run *after* the
gates were green found what the gates could not. Do not resurrect it.

**THE THING WORTH LEARNING FROM THIS RELEASE — a fix wave needs its own audit.**
The v3.7.0 diff was audited (6 finders, 27 findings, all fixed with red-on-revert proofs) and every
gate was green: verify EXIT 0, e2e 70/70, CI 5/5, three signatures deep-verified over published
bytes. **But the fix wave itself — 27 findings' worth of new code across five agents and three
follow-up passes — had never been adversarially reviewed.** A second audit over *the fixes* (106
agents, 33 candidates, a 3-skeptic refutation panel per finding, 40 refuted) found two things worth
stopping a release for. Full record: `docs/DECISIONS.md` 2026-09-02/03.

1. **The first-run wizard could NULL a capital base the user had already set.** Step-1's boxes were
   state seeded once at mount, so "Run setup again" re-opened over EMPTY boxes and Continue read
   empty as *"cleared on purpose"* — probe: ₹5,00,000 equity and ₹2,00,000 F&O wiped, with a
   success toast. `app/layout.tsx` states the guarantee it broke in as many words. **The only
   v3.7-introduced path in either audit that destroyed user data.**
2. **Class 1 (`recordAudit` before/after key-set asymmetry) survived the FIRST audit's own fixes, on
   irreversible paths.** After an account merge the log claimed the user's weekly-review prose,
   completion and score were all cleared — when the note had been APPENDED to and neither other
   column moved; the b/f-loss merge said the same of a tax carry-forward record; and clearing the
   STT box really re-priced a segment while the log said nothing about STT. Fixing four instances
   had not closed the class.

**Verified 2026-09-03 (numbers observed, not recalled):**
- `npm run verify` **EXIT 0 — 211 test files / 3,434 tests** (was 2,899/188 at the v3.6.0 cut).
- **e2e 70/70 EXIT 0** (was 54), 22 specs.
- **CI 5/5 green BEFORE the tag.** The Windows job — *"what the release job needs"* — **refused an
  earlier head and was right to**: `tests/lenses-members-route.test.ts` re-read the whole book, the
  batches and the grouping on every call (~45 times), which blew vitest's 5 s default on the slower
  runner while ubuntu and macOS passed. De-duplicated to 1.86 s, and the fix re-proved red-on-revert
  so the caching could not turn the test into a comparison of the route against itself.
- Release workflow 3/3 platforms; `release:verify v3.7.1 --deep` → **all 3 signatures
  cryptographically verified over the PUBLISHED bytes under `4FF85F3BBE1DA21D`, "Safe to publish"**.
- Desktop build EXIT 0; BUILD_ID `nxyxCgKcmwiK3N2jsWAHF`; all v3.7 markers present in **server AND
  client** chunks.
- Client ZIP `Vyuha_3.7.1_Client_Package.zip` — 12 entries, installer SHA-256
  **`9C2501248A157D7203005F177481A4416347AAC14159770BDC38E8236576ED0A`** (CHECKSUMS.txt).
- Bump printed **3 files — correct for a PATCH**; the sidebar footer carries MAJOR.MINOR only and
  stays `v3.7`. package-lock roots hand-edited **2/2**, re-parses, 770 entries, `npm ls esbuild`
  resolves. (At 3.6.0 that string appeared THREE times — the third was tailwind-merge's own version.
  Check before any global replace.)

**Perf — double sweep, seeded 25,000-trade perf DB, production build, 129 visits, 1500 ms budget:**

| Route | v3.7 baseline | v3.7.1 final | Verdict |
|---|---|---|---|
| `/lenses` | 1718 / 1557 | **917 / 917** | fixed — roughly halved |
| `/review` (new) | — | 1101 / 1069 | under budget |
| `/trades` | 2204 / 1949 | 2054 / 2173 | **the one remaining breach — deliberately out of scope** |

**⚠ WHY `/trades` IS STILL OVER BUDGET, AND WHY THAT IS THE RIGHT CALL.** It is already
virtualised, so the only lever left is server pagination → `LIMIT/OFFSET` → **a total order on
trades**. Appending `id` is safe and discharges both open clauses, **but it is NOT output-neutral**:
`taxByFy` per-FY sums move in the last paisa (REAL rupee doubles — the ledger's integer-paise
guarantee does NOT transfer), a harvest lot's `offsets`/`partial`/`carry` status can flip, and the
holding clock's top-15 can change membership. Also `created_at` is SECOND-resolution and the
importer never sets it, so **a whole import batch shares one timestamp** — real tie groups are
batches, not pairs. **It is its own change with its own before/after proof, and it belongs at the
front of v3.8 "Money correctness". The owner asked about folding it into v3.7.1 on 2026-09-03 and
the answer was no, for these reasons.**

**What v3.7.1 ships** (full copy in `CHANGELOG.md`): Trade Review Desk at `/review`
(Pro/lifetime after the 7-day trial) — per-trade review queue, Sunday weekly ritual, transparent
five-component Process Score; Discipline 2.0 (the same score replaces the 3-part weekly one; weeks
under 10 closed trades REFUSE instead of scoring 0 — this moves numbers on upgrade, and the
₹9,500/₹25,000 substitutions are gone from the score and the Target Tracker); first-run onboarding;
dated advance-tax challan ledger (each instalment measured paid-as-of its own due date, s.408(3)
31-March cut, Schedule IT export blank-never-0); capital resolves per account on **eight** more
surfaces (the backlog said seven — the dashboard tile was the missed one, and compounding made this
wrong on SINGLE-account books too); `/lenses` ~2× faster with no figure moved; durable Telegram
failure note. Migrations **0055–0058**.

**OPEN — owner actions:**
- ✅ **WDSI (SmartScreen) submitted for v3.7.1 (owner-confirmed 2026-09-03)** with the CLIENT ZIP's
  installer, SHA-256 `9C2501248A157D7203005F177481A4416347AAC14159770BDC38E8236576ED0A`. **v3.7.1 has
  no open release actions.**
- **No winget PR while microsoft/winget-pkgs #421585 is open.**

**NEXT: v3.8.0 "Trust the import" → v3.9.0 "Trust the numbers" — PLAN APPROVED 2026-09-03, NOT YET IN BUILD.** *(Superseded 2026-09-04 — v3.8.0 is BUILT and in audit; see the block above.)*
The spec is `docs/V380_BUILD_PLAN.md` (twelve owner decisions taken via pop-up, all recommended
options; research recorded in `docs/DECISIONS.md` 2026-09-03, eight entries). Live Desk → v4.0.
Start the next session from `docs/prompts/NEXT_SESSION_V380.md`. Two things it fixes are LIVE on
the owner's own book today — see §7. Owner inputs owed (Dhan ×2 exports etc.) are listed in the
plan's §3.

---

## 2a. Superseded — the v3.5.1 / v3.6.0 era (accurate history; v3.7.1 is the release)

**v3.5.1 is LIVE (owner-confirmed 2026-09-01):** draft published (`releases/latest` moved
off v3.3.0), mirror pushed, installed and working on a non-build machine, and — closing the
one flow never before exercised — the IN-APP UPDATE (prompt → download → relaunch) completed
on another user's machine. No open release actions. The parked v3.4.0 draft is superseded
(safe to delete whenever). Demo prep: `docs/owner/DEMO_RUNBOOK.md`.

**v3.6.0 IS CODE-COMPLETE, AUDITED, AND GATE-GREEN (2026-09-02) — release ritual pending.**
Built per the owner-approved plan in `docs/V360_BUILD_PLAN.md` (4-bump roadmap: v3.6.0
Navigate & Connect → v3.7.0 Review & Discipline → v3.8.0 Money correctness → v3.9.0 Live
Desk; eleven owner decisions in DECISIONS.md 2026-09-02). Shipped in the working tree,
every stage behind its own full `npm run verify`:
sidebar regroup (9 groups incl. Import/Tax/Back Office) + fold + drag/checkbox customizer
with legacy-order migration; Expected-capital goals (migration 0052, ₹/% per bucket, frozen
baselines, per-account-sum aggregate); Dhan PIN+TOTP connect-once (server-gated consent, in
auth_json — no migration); Zerodha official session exchange (user_id-bound, no enctoken);
opt-in auto-pull on launch (unattended brokers only, never forces past a 409); opt-in
Telegram EOD digest (per-user bot, vault-held token, atomic once-a-day claim, degrade to
in-app note; migration 0053); b/f-loss editor (migration 0054, overlap+future-FY guarded);
egress guard test + advice-lint widening; b/f seed param in computeTaxTimeline; claims-copy
truth pass (PRIVACY/README/landing/help now state four network kinds; CHANGELOG gained the
missing v3.5.x entry + v3.6.0).
**Verified 2026-09-02:** `npm run verify` EXIT 0 — **2,896 tests / 188 files** (was
2,623/172); e2e **54/54** EXIT 0 (2 new specs); perf double-sweep: faster than v3.5.1 on
every flagged route (worktree-measured — the /lenses breach is v3.5.0-vintage, DECISIONS
2026-09-02; /lenses windowing = v3.7 backlog). **Adversarial audit DONE: 6 finders, 22
findings, all fixed same-day with red-on-revert proofs** (worst: b/f-loss double-count
misstating tax ₹10k in probe; aggregate goal overstatement; missing Dhan consent gate; IST
31-day window bug) — full record DECISIONS 2026-09-02.
**REMAINING FOR v3.6.0 (release ritual, not build):** (1) ✅ DISCHARGED 2026-09-02 — the
owner live-verified Dhan PIN+TOTP end-to-end on his real account (mint → preview →
cached-token commit, 5 trades, 0 duplicates); two undocumented Dhan behaviors found and
fixed same-session (error-in-200 envelope; one mint per 2 minutes → reuse-first token
cache) — DECISIONS 2026-09-02.

**v3.6.0 RELEASE CUT, TAGGED AND DEEP-VERIFIED (2026-09-02).** Feature commit `def0614`
(100 files; package-lock NOT in the diff — zero new deps) → bump commit `3224547` (bump
printed 4 files, footer → v3.6; lockfile roots hand-edited diff exactly **2/2**, re-parses,
770 entries, `npm ls esbuild` resolves 0.28.1; Cargo.lock **1/1** via cargo). Verify EXIT 0
pre- AND post-bump — **2,899 tests / 188 files** (the client-docs guard caught TERMS.md +
deck still at 3.5.1 mid-ritual; fixed). Desktop build EXIT 0; BUILD_ID
`n8bYuGUjAqAjL2dogpBT4`; v3.6 markers ("Back Office", "Expected capital", the Dhan
second-factor consent, "Vyuha connected — test alert") present in server AND client
chunks; both local `.sig` decode to **`4FF85F3BBE1DA21D`**. Client ZIP
`Vyuha_3.6.0_Client_Package.zip` — 12 entries, installer SHA-256
`040D7B73BF7BECD80A05C810CC493076E96818232E741F171E95A3116C7278FC` (CHECKSUMS.txt). Commit
pushed → **CI run 33605077412 ALL 5 JOBS GREEN BEFORE TAGGING** → tag `v3.6.0` → **Release
workflow 33605490343 success, all 3 platform jobs** → `release:verify v3.6.0 --deep` →
**all 3 signatures cryptographically verified over the PUBLISHED bytes under
`4FF85F3BBE1DA21D`, "Safe to publish"**. Draft: 9 assets; `releases/latest` still v3.5.1;
`revocations` re-checked `prerelease:true`, untouched.

**v3.6.0 IS PUBLISHED, MIRRORED, AND INSTALLED CLEAN ON A NON-BUILD MACHINE
(owner-confirmed 2026-09-02).** WDSI submitted the same day with the CLIENT ZIP's
installer (SHA-256 `040D…78FC`). No open release actions except: no winget PR while
microsoft/winget-pkgs #421585 is open. Standing owner preference (recorded): at every
release's WDSI step, hand the owner the filled form details (file, hash, category,
Additional-information text) UNPROMPTED.

**v3.7.0 "Review & Discipline" is next** — scope in `docs/V360_BUILD_PLAN.md` roadmap
(Trade Review Desk, Pro/lifetime-gated · Discipline 2.0 · first-run onboarding · dated
challan ledger), plus small carry-overs from v3.6: the /lenses windowing pass (DECISIONS
2026-09-02 perf entry), the 7 sibling global-capital reads (listed in the goals build
report; performance page is fixed, the rest still read global settings), and the
OS-notification fallback for Telegram (deliberately not built in v3.6).

*(Superseded planning note: the pre-approval backlog below is retained for history; items
1–7 are slotted into the roadmap bumps.)*

**v3.6 candidate backlog (as it stood pre-approval, in rough priority):**
1. `direction` column migration + backfill (the A6 heuristic's full fix; also unlocks
   stop-migration coverage on fully-closed rows, taxpnl short-side handling, and richer
   seller analytics — three surfaces currently exclude-and-say-so).
2. Advance-tax dated challan ledger (real payment tracking; the engine header documents
   today's single-cumulative-figure simplification).
3. Pre-journal brought-forward losses input (computeTaxTimeline's seed-lots param already
   accepts them; needs a small table + editor).
4. Vyuha Intelligence LLM narration adapters (Ollama-if-present first, BYO-key later) —
   the fact contract in lib/intelligence/insight.ts is built for exactly this.
5. Futures import path still unexercised — no provided file has a futures row.
6. Popup rollout remainder (~10 ad-hoc stat tiles listed in the shell recon), TradeReplay's
   duplicated caveat line, e2e specs for lens popups / Trade Craft tabs.
7. Closed imported eq_mtf trades get no interest estimate (open ones accrue via the daily
   job); route through the accrual job's epochSpans path if built. Upstox remains schema-only.

**⚠ v3.5.0 WAS NEVER PUBLISHED AND MUST STAY THAT WAY.** After tagging, a 15-agent
adversarial audit of the diff confirmed 10 new bugs (0 refuted; two silently rewrite money —
per-share FMV fed to classifyGain, seed epochs shadowing user-edited charge rates; one
reintroduced the 2026-08-12 misclaim class). All 10 fixed the same session; the v3.5.0 DRAFT
was deleted (its tag remains for history); **v3.5.1 is the release** — same feature set plus
the fixes. Full record: DECISIONS 2026-09-01 (audit entry). The v3.5.0 Release run also
exposed a flaky release gate (vault DPAPI test asserting an environment property on the CI
runner) — the test now verifies the designed machine-wrap fallback instead of failing.

**v3.5.1 verified locally:** 2,623 tests / 172 files, `npm run verify` exit 0; BUILD_ID
2026-09-01 04:07 IST; v3.5.1-only marker strings present in server AND client chunks; both
installer signatures verify over their actual bytes under key `4FF85F3BBE1DA21D` (deep, not
"✓ signed"); `Vyuha_3.5.1_Client_Package.zip` packed (installer SHA-256 `DBB5…D3B3`—see
CHECKSUMS.txt); CI green on the release head BEFORE the tag.

**Release proofs on record:** deep verification ran against the PUBLISHED draft assets —
all 3 platform signatures verified over the published bytes under key `4FF85F3BBE1DA21D`
("Safe to publish", the verifier's own verdict) — and CI + the Release workflow were green
before the tag (the v3.5.0 Release run's Windows failure was the vault DPAPI test asserting
an environment property; fixed to verify the designed fallback).

**2026-09-01 — v3.5.0: the demo-hardening + Vyuha Intelligence release.** Owner-approved plan
in `docs/V350_BUILD_PLAN.md`; five DECISIONS entries dated 2026-09-01 carry the measured
numbers. Suite grew 2,288 → **2,602 tests / 171 files**; every stage gate was a full
`npm run verify` (typecheck+lint+test+build), all green. What shipped, verified:

- **Zerodha Console tax P&L imports natively** (was: fell to the column mapper — detection
  read only sheet 0). Reconciled vs Zerodha's own summary on two real FYs: profit Δ=0 both,
  charges Δ=₹0.00 / −₹187.31 (the file's own exits-only gap, test-pinned). Broker charges
  stored via `reportedCharges`; NSE compact contract grammar in `classify.ts` (693 rows that
  used to classify as EQUITY now index/stock options). Fixtures:
  `tests/fixtures/redacted/zerodha-taxpnl-fy2425/2526.xlsx` + real files in `private/`.
- **Vyuha Intelligence**: deterministic engine (`lib/intelligence/`), Insight contract
  (descriptive-only regex, sample floors, coverage-with-claim) enforced by
  `tests/intelligence-contract.test.ts` over both registries (cockpit 8 rules incl.
  revenge-reentry-minutes + sizing-after-loss with Wilson CIs; lens-group 6 rules).
- **Arjun's Eye = five-tab Trade Craft cockpit** (Cockpit / Stop-losses / Trailing /
  Winners-vs-losers / Exits) on a new 31-col ARJUN_FIELDS projection; lens drill-down cards
  are insight popups (LensEdge widened Pro-side, per-group charge heads server-summed).
- **Turnover on BOTH bases** (owner decision) with an audit read on each — measured 6.5–8.7×
  apart on the real book; stale 8th-ed banner gone; audit badge resolves per-FY via statute.
- **Bucket A/B/C audit fixes all landed** incl. the systemic capital purge (9 files;
  `tests/capital-fallback-guard.test.ts` bites), staged-short heuristic (migration → v3.6),
  generic-mapper scrip-day aggregation, import guards (422s), harvest→net+grandfathering,
  s.72(1) b/f set-off, charge-symmetric scaling, applyOverride MTF resync, IPO exit-date
  rate epoch, exitTrigger writers (column was 100% null — writers now exist).
- **Tax pair enhanced**: harvest what-if simulator (nothing pre-selected), LTCG headroom,
  s.425(4) relief inputs, presumptive single-instalment, persisted calc inputs, loss ledger
  with expiry FYs (`lib/analytics/loss-ledger.ts`), harvest→instalment link.
- **Session plan**: watchlist import (txt/csv/xlsx/pdf-confirm), alias/ISIN canonicalisation
  (fixed the off-watchlist false positive), per-symbol own-book stats, review loop closed.
- **Metric education**: 33-entry `lib/domain/metric-help.ts` + two-way drift test; both
  max-drawdown conventions named in-product.
- Demo runbook: `docs/owner/DEMO_RUNBOOK.md`. Deferred to v3.6 (recorded): direction column
  migration + backfill; dated challan ledger; Ollama narration adapter; futures fixture
  (no provided file has a futures row — path still unexercised).

## 2b. Previous state — verified 2026-08-31 (v3.3.0 LIVE; v3.4.0 cut)

**2026-08-31 — v3.3.0 IS PUBLISHED AND INSTALLED** on the owner's machine and one other user's,
both clean fresh installs. `releases/latest` moved to v3.3.0; `revocations` still
`prerelease=true`. **The updater's cryptographic path is PROVEN** — the published
`windows-x86_64` signature verifies over the published 34,935,482-byte installer under the app's
own pubkey. The in-app update FLOW (prompt → download → relaunch) from a v3.2.0 machine is still
unexercised; only the crypto failure mode is ruled out.

**2026-08-31 — v3.4.0 CUT: the render-windowing pass. Six perf-budget breaches → ONE.**
Opened the v3.0.0 six-route deferral with three parallel read-only analyses instead of trusting
the deferral note — **and the note was wrong about half of them.** Full anatomy and every
measured number: `docs/DECISIONS.md` 2026-08-31 "The render-windowing pass".

| Route | v3.3.0 | **v3.4.0** | What it actually was |
|---|---|---|---|
| `/strategies` | 6026 ms | **1022** | 673 rows, not 8,058 — **626 recharts mounts** in one commit |
| `/options-journal` | 5770 ms | **1082** | ~21 MB SSR HTML, ~56k form controls |
| `/equity` | 3208 ms | **931** | every row in the DOM; `DataTable` never got `virtual` |
| `/risk` | 2503 ms | **1349** | two unwindowed tables + three uncapped panels |
| `/lenses` | 2114 ms | **1276** | 23 of 43 columns never read |
| `/trades` | 2256 ms | 2040 | **deliberately untouched — see below** |

**NOT ONE FIGURE ON ANY SCREEN MOVED.** No SQL predicate changed, no ORDER BY changed; only the
DOM is windowed, every aggregate is still computed over the full set. Every shortened list
STATES what it held back (`components/ui/show-more.tsx` client-side,
`components/ui/capped-note.tsx` for server components — the latter has no `"use client"` on
purpose, or it would drag three server panels across the boundary).

**⚠ WHY `/trades` WAS LEFT.** It is already virtualised, so its 23.5 MB payload needs server
pagination → `LIMIT/OFFSET` → **a total order on trades**. Appending `id` is SAFE and discharges
both "Invalidated if" clauses on record, **but it is NOT output-neutral**: `taxByFy` per-FY sums
move in the last paisa (REAL rupee doubles — the ledger's integer-paise guarantee does NOT
transfer), a harvest lot's `offsets`/`partial`/`carry` status can flip, and the holding clock's
top-15 can change membership. **Do it as its own change with its own before/after proof — never
inside a perf pass.** Note also: `created_at` defaults to `datetime('now')` (SECOND resolution)
and `lib/import/commit.ts:536` never sets it, so **a whole import batch shares one `created_at`**
— real-book tie groups are batches, not pairs.

**`release:verify --deep` now exists** and verifies a signature over the published BYTES, not
just its key id — the v2.98.0 failure mode, which key-id decoding structurally cannot see.
9 tests in `tests/minisign-verify.test.ts` generate a real Ed25519 keypair, including the
`ED`/`Ed` inversion trap (minisign `ED` = prehashed BLAKE2b-512) that makes a GOOD release report
as broken, and the right-key-id-wrong-key case.

**Verified 2026-08-31:** `npm run verify` **EXIT 0** — **2,288 tests / 153 files** (was
2,266/151), lint **0 problems**, production build clean, EXIT 0 pre- AND post-bump. Bump printed
**4 files** (footer → `v3.4`); `package-lock` roots hand-edited (diff exactly **2/2**, parses,
770 entries); `Cargo.lock` **1/1**. Desktop build EXIT 0; BUILD_ID
`gBik6qvd85Xf6Tv2_yvty` → **`EBcGUYFxPIPOxy2zLQ31h`**; both local `.sig` **verify over their
binaries** on `4FF85F3BBE1DA21D`. Client ZIP 12 entries, `## New in v3.4.0`, policies at v3.4.0,
zero macOS claims. Installer SHA-256
`8B710E0A068985322415579C3E5323AF4FEE449FEFFF894A0F349C0CE9C65B49`.

**A measurement trap, recorded.** The first post-fix sweep showed `/lenses` at 2557 ms — worse
than baseline, on a route not yet touched — while `/trades` improved untouched. Both were noise;
a second sweep put `/lenses` at 2063. **Two untouched routes moving in opposite directions is the
signature of variance. Re-run before believing one sweep.**

**Regression net:** `tests/render-windowing.test.ts` (13 source guards) pins every window, cap
and projection, because `perf:sweep` is NOT in CI and **none of these five routes has an e2e
spec** — which is exactly how six breaches accumulated unnoticed for two releases.

## 2-hist. v3.2.0 era — superseded (kept for the v3.3.0 build record)

**2026-08-31 — v3.2.0 IS PUBLISHED, MIRRORED, AND INSTALLED ON A NON-BUILD MACHINE** (owner
confirmed). The v3.2.0 owner-steps list below is therefore DISCHARGED except WDSI.

**2026-08-31 — v3.3.0 IN BUILD. Phase 0 (correctness) is CODE COMPLETE AND VERIFIED.** Built
from four independent research streams. **Owner cancelled the separate v3.2.1 patch on
2026-08-31: Phases 0–3 ship as ONE v3.3.0 minor.** **Plan, phases and every statutory citation:
`docs/V330_BUILD_PLAN.md`. Reasoning: `docs/DECISIONS.md` 2026-08-31.**

**THE HEADLINE FINDING — the governing statute changed under us.** The Income-tax Act, 1961 is
repealed; the **Income-tax Act, 2025 came into force on 1 April 2026** (verified in the Gazette
text, not commentary). Every section number this app displays is repealed law for tax year
2026-27: 111A→s.196, 112A→s.198, 43(5)→s.66(31)/(33), 44AB→s.63, 44AD→s.58, 234C→s.425,
87A→s.156, 115BAC→s.202. **The arithmetic survives; the citations do not** — the ₹10 Cr/₹3 Cr
limits and the 15/45/75/100 instalments are unchanged and grandfathering survives verbatim as
s.90. Re-labelling is **Phase 1**, done as effective-dated epochs (WS1's shape) so historical
FYs keep their 1961 citations.

**What Phase 0 fixes (all verified against the ENACTED Finance Act, 2026, No. 4 of 2026, which
the owner supplied — note the Bill, No. 3 of 2026, is NOT authoritative and differs):**

1. **F&O turnover omitted option premium, and that number fed `auditVerdict`.** Current ICAI
   Guidance Note **11th ed. (2026) para 5.11(b)(ii)** requires it. The trap: premium was removed
   in the 8th ed. (2022) and **REINSTATED in the 9th (2023)** — web search still returns the
   superseded answer confidently.
2. **Three turnover formulas → one module** (`lib/analytics/turnover.ts`), which also now owns
   the segment sets that had four copies. `itr-schedule.ts` had been using `abs(NET P&L)`.
3. **s.425(2) safe harbour** (≥12% by 15 Jun, ≥36% by 15 Sep — **first two instalments only**)
   was unimplemented, so the planner charged interest the statute does not.
4. **s.425(4) relief**, opt-in and payment-tested, never inferred.
5. **`harvest.ts`'s frozen rate copy deleted**; rates resolve by date.
6. **`lib/analytics/tax.ts` now has tests** — it was the only tax module without any.

**DO NOT "FIX" THE s.425 INTEREST RATE.** The Act's Table states flat 3/3/3/1; the existing
`1% × months` with months 3/3/3/1 reaches the same figures and is correct. Multiplying the month
count by 3% would treble it.

**Phases 1–3 are also COMPLETE** (2026-08-31):
- **Phase 1 — statute epochs.** `lib/analytics/statute.ts` resolves citations BY TAX YEAR via
  concept keys. Wired through `itr.ts`, `itr-schedule.ts`, `advance-tax.ts`, `tax-itr.ts` and
  the advance-tax UI. A 2024-25 pack keeps "S.111A"; a 2026-27 pack says "s.196".
- **Phase 2 — monthly depth on EXISTING screens.** `lib/analytics/monthly.ts`:
  "Month detail" on `/reports/monthly` (trades, win rate, net, charges, drag, best/worst, and a
  month-over-month that is BLANK across a gap rather than inventing a trend), and
  "Realised by head, by month" on `/reports/tax` — deliberately NOT called a monthly tax
  breakdown, with `MONTHLY_HEAD_CAVEAT` travelling with it.
- **Phase 3 — tax levers on `/reports/harvest`.** `lib/analytics/tax-levers.ts`: the s.109
  in-year set-off asymmetry, the STT deductible/forfeited split, and the holding clock. (C) is
  enforced by ABSENCE and a test fails on any export named like a recommendation.

**Verified 2026-08-31:** `npm run verify` **EXIT 0** — **2,266 tests / 151 files** (was
2,184/146), **lint 0 problems**, production build clean, **EXIT 0 both pre- and post-bump**.
Rendering verified against the repo dev DB (all five tax/report routes HTTP 200, zero server
errors, real values: ₹28,478 STT forfeited across 42 delivery trades vs 85 business-head
trades). Dev server stopped afterwards.

**RELEASE CUT AND VERIFIED (2026-08-31):** bump printed **4 files — correct for a MINOR**,
footer → `v3.3`; `package-lock` roots hand-edited (diff exactly **2/2**, lock re-parses, 770
entries, `npm ls esbuild` resolves clean with vitest's vite on 0.28.1); `Cargo.lock` **1/1**.
Desktop build EXIT 0; BUILD_ID `dgicfH57tmsg4kuiEtMjE` → **`gBik6qvd85Xf6Tv2_yvty`** (15:03),
bundle carries all eight v3.3.0 markers (`Realised by head, by month`, `not a monthly tax bill`,
`Holding clock`, `s.66(31)`, `11th edition`, `Month detail`, `no interest`, `NEVER against
salary`). Local `.sig` ×2 and the packed ZIP `.sig` all decode to **`4FF85F3BBE1DA21D`**, equal
to `tauri.conf.json`'s pubkey. Client ZIP **12 entries**, WHATS_NEW first heading
`## New in v3.3.0`, all three policies "Applies to v3.3.0" dated 2026-08-31, zero macOS mentions
on client surfaces. Installer SHA-256 (ZIP copy)
`59C41B0D5CD7EF8EF739B059C1C8790845D02E4E83CFDCA280F7C38F6D44F136`.

Commit **`01332ea`** pushed → **CI run 33379160379 ALL 5 JOBS GREEN BEFORE TAGGING** → tag
**`v3.3.0`** → **Release workflow 33379504958 success, all 3 platform jobs** →
`npm run release:verify v3.3.0` → **all 3 `.sig` = `4FF85F3BBE1DA21D`, "Safe to publish"**.
**Draft release: 9 assets. `releases/latest` still v3.2.0 (a draft steals nothing);
`revocations` re-checked and still `prerelease=true`, untouched.**
**Two-binaries gap reproduced an EIGHTH time:** GitHub asset **34,935,482 B** vs the local/ZIP
build's **34,951,487 B** — 16,005 B apart. winget takes the GitHub hash; WDSI and buyers take
the ZIP's.

**Landing page was three releases stale (v3.0.0) and is now v3.3.0** — but the screenshot
caption still says "actual v3.0.0 build", which is TRUE and was deliberately left alone rather
than relabelled without regenerating the images.

**OWNER STEPS REMAINING FOR v3.3.0:** publish the draft → `npm run mirror:push` **from a real
terminal** (agent sessions run with `GIT_TERMINAL_PROMPT=0`, which blocks the Codeberg OAuth
refresh) → WDSI with the CLIENT ZIP's installer, not the GitHub asset → **no winget PR while
microsoft/winget-pkgs #421585 is open** → install on a non-build machine.

**⚠ THE LIVE DESKTOP DB ON THIS MACHINE IS PRE-0050.** `%APPDATA%/in.vyuha.tradejournal`
throws `no such column: effective_from` / `exit_trigger`, so **v3.2.0 has never been launched
here** and migrations 0050/0051 have not run against it. Not a code defect — but note that
`getHarvestTrades`' column projection hid the drift while full `db.select().from(trades)` pages
threw. Launch the installed app once before trusting any live-DB check.

**Owner decisions taken 2026-08-31:** epoch the statute (not a wholesale relabel); **ONE v3.3.0
carrying Phases 0–3** (the v3.2.1 patch was cancelled); bundle the 31-Jan-2018 FMV snapshot but
**NOT** dividend/bonus record dates — which **drops the s.175 stripping check**, the one lever
no competitor computes; owner supplies primary tax documents (done: enacted Finance Act 2026 +
Finance Bill 2026).

**REMAINING FOR v3.3.0:** Phase 1 statute epochs → Phase 2 monthly depth on existing screens →
Phase 3 tax-saving surface → docs/client pass → release ritual. **The Act change also reaches
the SALES surfaces** — any 1961-Act section number on the landing page, brochure or client docs
is stale for tax year 2026-27 and must be fixed in the same release, or the claims audit
(release skill §10) fails honestly.

**2026-08-30 — v3.2.0 CUT, VERIFIED AND TAGGED.** Built from two independent research batches
(deep-analytics market research, 16 agents; a competitor teardown, 14 agents), each with an
adversarial critic, plus ten owner decisions and a schema audit. **The plan, the decisions and
what was deliberately NOT built are in `docs/V320_BUILD_PLAN.md`.**

**What v3.2.0 ships:**

1. **Effective-dated charge rates (WS1).** `charge_config_uq` was
   `(broker, plan, segment, exchange)` with NO date column, so one rate row existed per key and
   every trade of every vintage priced at today's rate. Migration **0050** adds
   `effective_from`/`effective_to` and puts `effective_from` in the key. **Nothing re-prices on
   upgrade** — existing rows are stamped `1970-01-01` open-ended. `findRates` takes a REQUIRED
   date (that is what made the compiler find all 12 call sites across 8 files) and REFUSES,
   naming the windows on file, when no epoch covers it. Real epochs seeded from the primary
   source: **Finance Act 2026, NSE Circular 02/2026 ref NSE/FATAX/73524 dated 31 Mar 2026** —
   only three derivative rates moved (option sale 0.10→0.15%, option exercised 0.125→0.15% on
   intrinsic, futures sale 0.02→0.05%); equity delivery and intraday are explicitly "No Change";
   commodity CTT untouched. `settlement.ts` had been carrying BOTH superseded figures and so
   understated the STT jump it exists to warn about.
   **Scope stated precisely: `/reports/broker-compare` re-prices and is directly affected;
   `/reports/charges` accumulates stored `chargesTotal`, so effective dating reaches it only
   through what future imports write.**
2. **Statistical inference (WS2).** New pure `lib/analytics/inference.ts` — Wilson intervals
   (not Wald, which claims certainty from k=0), a t-interval for means, and **Benjamini–Yekutieli
   as the DEFAULT** multiplicity control because slices of one book overlap and BH's PRDS
   assumption does not hold. Wired into `/reports/edge`. **Show, never hide**: a slice failing
   correction is marked "not yet distinguishable" and stays (invariant 7).
3. **Segment depth (WS3).** The five books inside a book — Equity Intraday / Delivery / MTF /
   Options (Index) / Options (Stock). `SEGMENTS` already distinguished `index_option` from
   `stock_option`, so this needed NO data-model change — the single biggest de-risk. Verified on
   the real book: *"Equity Delivery made ₹28,133 over 48 trades while Options (Index) lost
   ₹1,05,416 over 79. The headline number is the two of them cancelling."*
4. **Four dead columns brought to life (WS4).** Exit session (`exitTime` was only a sort
   tiebreak), time in trade, order fragmentation (`buyOrderCount`/`sellOrderCount` were only
   charge inputs), and **why a trade was closed** (migration **0051**, `exit_trigger`) crossed
   with the `capturedPct` `mae-mfe.ts` already computes. Plus **stop migration**, mined from
   `audit_log` before/after — the journal stores the FINAL stop, so a trade whose stop was
   widened three times looked identical to one left alone.
5. **A latent bug (WS6).** `effectiveStop` returns the trailing stop UNCONDITIONALLY, so a long
   whose TSL is typed below its SL silently widened the working stop — and it governs both
   breach detection and capital-at-risk, so the position looked safer than it was on two screens
   at once. New `tsl_less_protective` warning; behaviour deliberately unchanged, because
   silently substituting the tighter stop would hide a data-entry error.
6. **Help gains truthful credential-protection copy**, folded into the `/settings` entry (the
   help guard enforces 1:1 entries↔screens, which is the right design). Every claim verified
   first: AES-256-GCM vault under an OS-held key, a sweep that rewrites plaintext as ciphertext
   on launch, **zero telemetry dependencies in package.json**, one outbound call at launch.
   **It names no competitor.**

**ADVERSARIAL REVIEW FOUND A BLOCKER AND IT WAS FIXED BEFORE SHIPPING.** `seed-core`'s refresh
looked rows up by the PRE-0050 identity, so a second epoch let an app update write today's rate
straight over the historical window — reproduced against real SQLite, silent in every direction
(the seeder logs "1 refreshed", the settings screen showed two identical rows). Pinned by
`tests/charge-epoch-seed.test.ts`. The review also caught **four false claims in comments and
docs**, including that `/reports/charges` re-prices; all corrected.

**Two review follow-ups were closed in the SAME release rather than deferred**, because both
would have made the release's own documentation false: MTF accrual no longer restates stored
P&L (`epochSpans` splits a holding period into the epochs that governed it; spans always sum to
the whole period, so one open-ended epoch accrues identically to before), and the charge editor
now shows plan and the effective window and says when a window is a CLOSED historical one.

**Suite: 2,184 tests / 146 files** (was 2,089/140). `npm run verify` **EXIT 0 pre- AND
post-bump** including the production build, no dev server running. **e2e 45/45 EXIT 0** (2.1 min).
Four doc guards green. Bump printed **4 files — correct for a MINOR**, footer moved to `v3.2`;
`package-lock` roots hand-edited (diff exactly 2/2, lock re-parses); Cargo.lock 1/1 via the build.

**Desktop build EXIT 0.** BUILD_ID `aSVMM39M9opB0dhqcX-HN` → **`dgicfH57tmsg4kuiEtMjE`**
(16:26 IST). Bundle carries `Segment depth`, `not yet distinguishable`, `five different
businesses`, `rounding tolerance` and the new `Trailing stop` warning. Both `.sig` files decode
to **`4FF85F3BBE1DA21D`**. Client ZIP **12 entries**, WHATS_NEW first heading `## New in v3.2.0`,
all three policies "Applies to v3.2.0" dated 2026-08-30, forbidden greps clean, packed `.sig` on
the live key. Installer SHA-256
`64C3C67B2312F135DCEC25093D8DAE2FC044095045FE5CAA3FB687CC34BC68DA`.

**RELEASE CUT AND VERIFIED (2026-08-30 ~17:30 IST):** commit **`a9b36a1`** pushed; **CI run
33307860318 ALL 5 JOBS GREEN BEFORE TAGGING** (Lint/typecheck/unit/build, Windows install +
tests, Playwright e2e ubuntu, Playwright e2e macOS-14, desktop bundle macOS); tag **`v3.2.0`**
pushed; **Release workflow 33308028543 success, all 3 platform jobs**; `npm run release:verify
v3.2.0` → **all 3 `.sig` = `4FF85F3BBE1DA21D`, "Safe to publish"**.
**Draft release: 9 assets. `releases/latest` still v3.1.1 (a draft steals nothing);
`revocations` re-checked and still `prerelease=true`, untouched.**
**Two-binaries gap reproduced a SEVENTH time:** GitHub asset **34,939,395 B** vs the local/ZIP
build's **34,950,440 B** — 11,045 B apart. winget takes the GitHub hash; WDSI and buyers take
the ZIP's (`64C3C67B…4BC68DA`).

**OWNER STEPS REMAINING:** publish the draft → `npm run mirror:push` **from a real terminal**
(agent sessions run with `GIT_TERMINAL_PROMPT=0`, which blocks the Codeberg OAuth refresh) →
WDSI with the CLIENT ZIP's installer, not the GitHub asset → **no winget PR while
microsoft/winget-pkgs #421585 is open** → install on a non-build machine.

**DEFERRED DELIBERATELY: the LIFO analysis lens.** Indian tax PRESCRIBES FIFO for demat-held
listed shares, so LIFO can only ever be a what-if view; a second P&L number that looks equally
official is a support and correctness hazard for marginal gain. The owner asked for it as an
analysis-only lens and it is the lowest-value item in the plan — held for a later release rather
than rushed into this one.

**NOT DONE / NOT VERIFIABLE HERE:** the installer has not been run on a non-build machine for
THIS version; the Zerodha F&O compact grammar IS parsed since v3.5 (`classify.ts`, pinned by `tests/zerodha-taxpnl.test.ts`) — an earlier line here said otherwise and was stale;
first-run onboarding (§8.4) remains genuinely unbuilt — the 2026-08-30 "onboarding completed"
was a BUYER onboarding, recorded separately and deliberately kept apart from the feature.

*Below: the v3.1.1 and v3.1.0 cuts — accurate history.*

*Below: the v3.1.0 cut, verified 2026-08-29 — accurate history.*

**NOW: v3.1.0 IS IN PROGRESS (2026-08-29 — docs/claims pass DONE this session, all uncommitted;
bump NOT yet run, package.json still 3.0.0).** What v3.1.0 ships, per the verified ship list:
(1) **Account deletion with scoped options** — per-account Delete in Settings; the dialog offers
Delete-everything or Merge-into-another-account (target picker) plus a broker-connections choice
(delete, or move under merge); a live server-computed preview shows exact per-table counts,
duplicate-trade collisions and warnings before a type-the-account-name confirmation arms the
button. Deletions are snapshot-first and transactional: trades, ledger, IPOs, imports, sessions
and capital history are recoverable from Deleted items (the snapshot recreates the account);
broker credentials are NEVER written to snapshots — gone for good, and the dialog says so.
Merges keep every trade link (account-keyed UPDATEs, ids unchanged), skip-and-report duplicates,
and carry the compounding marker as `min(source.pnlRolledIn, max(0, moved realised P&L))` with
`compoundRealised` refusing a negative available figure (full rationale: DECISIONS 2026-08-29,
account-deletion entry; code `lib/queries/account-delete.ts`, trash envelope v2 in
`lib/trash-format.ts`). (2) **Import Help v2** — cards open as full pop-up guides (bigger text)
with verified per-broker OpenAlgo setup (Dhan + Upstox live-verified; Groww/Paytm/Kotak/Angel/
Zerodha documented), each pointing at two NEW client-package files:
`docs/client/OPENALGO_SETUP_GUIDE.html` + `.docx` (install, multi-instance, daily login,
per-broker .env deltas, troubleshooting from real testing). (3) Tour video films in the Aurora
skin (flat panels) with two Terminal-skin scenes; the music bed now loops the full runtime.
(4) **Suite: 2,070 tests / 138 files / 15 load cases / 45 e2e flows** (orchestrator-verified;
e2e run IN PROGRESS at the time of this docs pass — confirm its exit before the bump).
**Docs pass done here (this session, all uncommitted): CHANGELOG `## v3.1.0` entry; README
Now-line → v3.1.0 + new first history quote; client README `## New in v3.1.0` (names both
OpenAlgo guide files); deck chips → v3.1.0; INSTALLATION_GUIDE installer example
`Vyuha_3.1.0_x64-setup.exe` + footer `v3.1`; PRIVACY/TERMS/REFUND → "Applies to: Vyuha v3.1.0
and later" dated 2026-08-29; DECISIONS 2026-08-29 account-deletion entry. The four doc-guard
suites re-run green after the edits: `readme-claims` + `client-docs-version` + `help-content` +
`no-indicators-in-client-docs` = 39 passed / 4 files, EXIT 0 (2026-08-29). README test-count
figures untouched (already synced to 2,070 by the orchestrator).**
**v3.1.0 CUT AND VERIFIED (2026-08-29 ~13:15 IST) — every step above completed:** e2e 45/45
twice (pre- and post-review-fix); Aurora tour filmed 08:56 and sent (T-0 voice approved,
T-1..12 pending from owner); adversarial review found 1 blocker + 6 should-fixes in account
deletion (snapshot completeness, pnlRolledIn withdrawal trap, restore-into-collided-id,
archived-target stranding, in-flight-import ghost trades, whitespace names) — ALL fixed and
pinned by tests; bump 3.1.0; verify 2,070/2,070 EXIT 0; desktop build EXIT 0 (BUILD_ID
2026-08-29 12:43, bundle markers OPENALGO_SETUP_GUIDE + "Merge into" in server AND client
chunks, `.sig` decodes to `4FF85F3BBE1DA21D`); client ZIP 12 entries incl. both OpenAlgo
guides (installer SHA-256 `A7A4984969D061F78B37BC62E6F4ACD341DDF8B25DC6119A3AF8C4D03D68F841`);
CI 5/5 green BEFORE tag; tag `v3.1.0`; Release workflow success; `release:verify v3.1.0` all
3 sigs live key, "Safe to publish"; **draft 9 assets — owner: publish → mirror:push → WDSI.**

*Below: the v3.0.0 cut, verified 2026-08-29 — accurate history.*

**v3.0.0 (2026-08-29, docs/claims pass was done uncommitted, bump then run —
this block written when package.json was still 2.99.104).** What v3.0.0 ships, all verified today: (1) the all-accounts
Import view lists EVERY connected broker API + OpenAlgo instance with per-account labels (was:
silently collapsed to account 1), saving a connection asks which account it belongs to, and
Pull & commit always books into the connection's own account — invariant-9 fix, latent
cross-account write closed; (2) a new **Import Help** sidebar tab (Journal group) — per-broker
download/API-setup cards derived from the import registry, guarded by a new test; (3) the perf
pass, measured on the new 42-route sweep against a seeded 25,000-trade book (production build):
**Cash & Ledger 27,313 → 901 ms median** (113 MB SSR/RSC payload, not SQL — sums/running
balance into SQL, 200-row pages, export on click), corporate actions 1,645 → 654 ms, dashboard
1,873 → 1,312 ms, **overall median 1,195 → 987 ms, budget breaches 13 → 6, console errors
3 → 0**; six payload-bound routes stay above the internal 1.5 s budget at that tier (options
journal/strategies ~6 s at 8,058 rendered option rows; equity/risk ~3 s; trades/lenses ~2.2 s)
— deferred as v3.0.x pagination, no algorithmic defect (DECISIONS 2026-08-29); (4) the harness
itself: `npm run perf:seed` + `npm run perf:sweep`, load suite now **15 cases** (new
a7-cash-ledger), all green. **Suite: 2,050 tests / 137 files, verify EXIT 0.** OpenAlgo is now
ADVERTISED IN WRITING (owner decision 2026-08-27): root README, client README, deck, landing
FAQ, CREATOR_KIT pre-approved claims all carry the honest framing (off by default, credentials
go into the user's own OpenAlgo instance, never Vyuha; Groww/Paytm/Kotak same-day pulls);
landing-page.standalone.html needs `npm run landing:build` re-run before the next send.
**e2e: 45/45 PASSED (2.1 min, exit 0).** Bump to **3.0.0** done (4 files synced, footer v3.0;
package-lock roots hand-edited, 2 lines only; Cargo.lock at 3.0.0 via the build). Post-bump
verify EXIT 0. Desktop build EXIT 0: `Vyuha_3.0.0_x64-setup.exe` + `.msi`, BUILD_ID
`LMtVNbTk51bL3Id7sqMPN` (2026-08-29 01:36), `/import-help` route + "Import Help" label present
in server AND client chunks, both `.sig`s decode to key id `4FF85F3BBE1DA21D` (live key).
Client ZIP `Vyuha_3.0.0_Client_Package.zip` packed AFTER the docs pass (10 entries, installer
SHA-256 `8D35DCE554CB38CA81D5B02DB14279FC8AAB8A86F81E88C66A94CF5810B7B170`).
landing:build re-run after the 4-API fix (standalone page current).
**RELEASE CUT AND VERIFIED (2026-08-29 ~02:00 IST):** commit `a33434c` pushed; CI run
33207259927 ALL 5 JOBS GREEN before tagging (the three prior main CI runs were RED from
demo-script lint errors — fixed in the same commit); tag `v3.0.0` pushed; Release workflow
33207627450 success, 3 platform jobs; `release:verify v3.0.0` → all 3 `.sig` =
`4FF85F3BBE1DA21D`, "Safe to publish"; **draft release: 9 assets, `releases/latest` still
v2.99.104 until the owner publishes.** Landing page (GitHub Pages sharing link) rethemed
Terminal × Ember + v3.0.0 content + 22 screenshots re-shot from the v3.0.0 build, pushed
`7bf7eb7`. Tour re-film (Ember+Glow, v3.0 footer) launched same night.
**Owner steps remaining: publish the draft → mirror:push from a real terminal → WDSI with
the ZIP's installer → winget only when #421585 closes → voice pass per
docs/owner/demo-video/tour/VOICE-HANDOFF.md.**
*The table below is the v2.99.102-era state and remains accurate history.*

| | |
|---|---|
| Version | **v2.99.102** — committed `c8f5da6`, tagged `v2.99.102` (annotated `05bf628`), pushed 2026-08-27. Cut for the **live F&O pull wave** (commits `f235b97`/`6c0cecf`/`74b09e2` + release chore): Dhan API F&O classification from stated `drv*` facts, broker-stated marks on open positions, OpenAlgo multi-instance (`openalgo:<broker>` rows) + suspect-symbol refusal, collision-gated commits (409 + dialog), Portfolio Risk ₹ figures, partial-safe risk saves. **1,993 tests / 134 files, verify EXIT 0 post-bump.** Contract note 14721318 reconciled the wave at **−0.081%** (STT exact ₹1,222.00; engine's 0.15% options STT CONFIRMED by the broker's levy). **GitHub release v2.99.102: DRAFT, 9 assets** (Release workflow 33007000399, all 3 platform jobs success; CI run 33006628870 all 5 jobs green BEFORE tagging); `release:verify v2.99.102` → all 3 `.sig` = `4FF85F3BBE1DA21D`, "Safe to publish"; `releases/latest` still v2.99.101; `revocations` still prerelease. Installer `BUILD_ID 7GuZQoSZopVUvw7qrgfoI`, both v2.99.102 marker strings in the bundle, local `.sig`s decode to the live key. Client ZIP `Vyuha_2.99.102_Client_Package.zip` audited (10 entries, WHATS_NEW v2.99.102, Applies-to 2026-08-27, forbidden-grep clean, installer SHA-256 `02F5E9EFE34C32F463778F534EF753C67FB5E4B560DEBDD5C9977966CDCCCC51`). Two-binaries gap reproduced a FIFTH time: GitHub asset 34,862,395 B vs local/ZIP 34,876,330 B. **Owner: publish the draft; WDSI with the ZIP's installer; NO winget PR while #421585 is open; run `npm run mirror:push` from a real terminal (failed from the agent session — OAuth refresh blocked, documented).** *Previous:* **v2.99.101** — committed `cf8d3f3` (fix at `eada9fe`), tagged `v2.99.101`, pushed 2026-08-25. Cut to ship the **staged Book-exit closed-position fix** (a real user's dead end on 2026-08-24: percentage shortcuts of zero + a native `max=0` bubble blocking every quantity — DECISIONS 2026-08-25). Numbered a PATCH for the same reason as 2.99.100; the user's requested "2.99.99.101" is impossible (Cargo rejects a fourth segment, tested at the 2.99.100 release). *Previous:* **v2.99.100** — committed `f6e6324`, pushed 2026-08-21. Cut to ship the **pairing-engine quadratic fix** (C8). **Numbered a PATCH deliberately**: output is byte-identical and nothing about compatibility changed, so 3.0.0 would have signalled a breaking change that does not exist — the 3.0.0 milestone stays reserved for the public launch (§8.7). `2.99.99.1` was considered and is IMPOSSIBLE: Cargo rejects a fourth segment (`unexpected character '.' after patch version number`, tested on a scratch manifest). *Previous:* v2.99.99 — committed `e8198c2`, tagged `v2.99.99` (annotated tag `51b664d` → `e8198c2`), pushed 2026-08-20. Cut to ship the **Angel One live-pull fix**, which was broken in every build from v2.99.80 through the published v2.99.98. The OpenAlgo opt-in wave (`af228b5`…`b405ad9`) rides along **switched OFF and named in no buyer-facing document** — owner's standing decision: in-app only until a live pull is reconciled against a contract note |
| Branch | `main`, clean at `cf8d3f3` = tag `v2.99.101` (2026-08-25). One pending doc commit expected after this session: this VYUHA-STATE refresh |
| CI | **green on the release commit `cf8d3f3` — all 5 jobs — BEFORE tagging** (run 32770571928: Lint/typecheck/unit/build, Windows install + tests, Playwright e2e ubuntu, Playwright e2e macOS-14, desktop bundle macOS; no rerun needed). *Previous v2.99.100:* green on `f6e6324` — all 5 jobs — before tagging (run 32478431386, conclusion `success`; no rerun needed). *Previous v2.99.99:* run 32380322684 on `e8198c2`, also all 5 green: Lint/typecheck/unit/build, **Windows install + tests**, Playwright e2e ubuntu, Playwright e2e macOS-14, desktop bundle macOS. **No rerun needed** — the ubuntu Playwright browser-install step, which hung twice on earlier releases, completed clean this time |
| GitHub release (v2.99.101) | **PUBLISHED by the owner 2026-08-25T05:37:57Z and is `releases/latest`**; mirror pushed (main + tag verified on Codeberg). **UPDATER PROVEN LIVE: the owner's installed 2.99.100 was offered and applied 2.99.101 with no errors (2026-08-25)** — the full signature chain (CI-signed asset → installed pubkey) verified end to end on a real install. Defender static scan of the new installer clean at defs 1.457.321.0. **WDSI pre-emptive submission for v2.99.101 ATTEMPTED 2026-08-25 and BLOCKED BY THE PORTAL, not by us**: "An error has occurred" on submit in BOTH Brave and Chrome, correct account (`ktr.thejesh463@gmail.com`) verified by screenshot, and Submission history renders "0 of 0" even though the three 2026-08-22 case IDs are 3 days old (30-day retention) — a known recurring WDSI backend failure (multiple Microsoft Q&A reports with identical symptoms). The three Aug-22 cases live server-side regardless of the view; determinations arrive by email. **SUPERSEDED 2026-08-27: WDSI accepted a submission for v2.99.102** — `vyuha_2.99.102_x64-setup.exe` (the client-ZIP installer, SHA-256 `02F5E9EF…CCCC51`), **Submission ID `99e1ce8a-df30-48c3-8637-77cabbc14cde`**, 2026-08-27 09:00:39, "Incorrect detection", defs `1.457.350.0`, determination Pending. The portal's Submission history STILL renders "0 of 0" (the same backend view bug — the direct submission-details URL works, so the case is alive server-side; determinations arrive by email). The v2.99.101 pre-emptive submission was never accepted by the portal and is now moot — v2.99.102 supersedes it. *(Original pending action, kept for context:)* **retry the submission in 24–48 h** (form answers prepared and correct: file = ZIP's installer `BD605ADF…AD943C`, "Incorrectly detected", detection `N/A - no detection`, defs `1.457.321.0`); if still failing, escalate via the WDSI support form quoting the three existing IDs. Was: DRAFT with 9 assets (Release workflow 32771022050 success on all 3 platform jobs). `npm run release:verify v2.99.101` → **all 3 `.sig` = `4FF85F3BBE1DA21D`, "Safe to publish"**. `releases/latest` still v2.99.100 (a draft steals nothing); `revocations` re-checked: still `prerelease=true`. Two-binaries gap reproduced a FOURTH time: GitHub asset **34,860,644 B** vs local/ZIP **34,875,061 B** (14,417 B apart) — winget takes the GitHub hash, WDSI takes the ZIP's. **Do NOT open a winget PR for this version while #421585 (v2.99.99) is open.** Owner only: publish the draft; install on a non-build machine |
| GitHub release (v2.99.100) | **PUBLISHED 2026-08-21T16:30:25Z and was `releases/latest` (still is, until the v2.99.101 draft is published)** (verified via `gh` 2026-08-24; was a draft with 9 assets until the owner published) — Release workflow **32482047303** success on all 3 platform jobs. `npm run release:verify v2.99.100` → **all 3 `.sig` = `4FF85F3BBE1DA21D`, "Safe to publish"**. `revocations` still `prerelease=true`. Two-binaries gap reproduced a third time: the GitHub asset is **34,858,983 B** against the local/ZIP build's **34,863,579 B** — 4,596 B apart, so winget takes the GitHub hash and WDSI takes the ZIP's installer (DOC_AUDIT rows 15/16/20). **Owner only:** install on a non-build machine (partially discharged by winget's `08. Installation Validation` — installs on a bare VM; app-launch unproven) |
| GitHub release (v2.99.99) | **PUBLISHED by the owner 2026-08-20 15:46:10Z; was `releases/latest` until v2.99.100 (2026-08-21)** (9 assets; a draft until then) — Release workflow **32380767740** success on all 3 platform jobs (Windows x64, macOS Intel, macOS Apple silicon). `npm run release:verify v2.99.99` → **all 3 `.sig` = `4FF85F3BBE1DA21D`, "Safe to publish"** (this check needs an existing tag, so it can only run after tagging; it verifies the CI-signed assets, which use the repo secret `TAURI_SIGNING_PRIVATE_KEY`, NOT the local `.secrets` key — a separate fact from the local build's signatures). `releases/latest` moved from v2.99.98 to **v2.99.99** on publication, so existing installs are now offered the update. `revocations` re-checked after publishing: still `prerelease=true`, untouched. The release asset `Vyuha_2.99.99_x64-setup.exe` is **34,861,983 B** vs the LOCAL/ZIP build's **34,860,149 B** — 1,834 B apart, confirming again that these are two different binaries (see the 2026-08-20 DECISIONS entry). **Publish DONE. Live Angel One pull DONE — see §7.** Still open, owner only: WDSI (use the ZIP's installer) · winget (uses the GitHub asset) · install on a non-build machine. **Do NOT create or re-publish the `revocations` prerelease — it exists and must stay a prerelease.** |
| GitHub release (v2.99.98) | `v2.99.98` was a **DRAFT with 9 assets** (Release workflow 32301883296 success; owner publishes); `release:verify v2.99.98` → all 3 `.sig` = `4FF85F3BBE1DA21D`, "Safe to publish". **PUBLISHED by the owner 2026-08-20 03:23Z and is now `releases/latest`.** Its assets are built from `6e2dd80` — the commits after the tag are NOT in them, so the Angel One pull fix reaches nobody until v2.99.99 ships. Never re-upload assets onto a published tag: the updater compares versions, so an existing install would never be offered the same version again, and SmartScreen reputation and the ZIP's CHECKSUMS.txt are both per file hash |
| Client ZIP | `release-packages/Vyuha_2.99.101_Client_Package.zip` — 10 entries, installer SHA-256 `BD605ADF…AD943C`. Extracted and audited 2026-08-25: `WHATS_NEW.md` first section `## New in v2.99.101`; TERMS/PRIVACY/REFUND all `Applies to: Vyuha v2.99.101 and later` dated 2026-08-25; grep for `OWNER:`, `macos` and `pine script|tradingview` all return nothing; packed `.sig` decodes to `4FF85F3BBE1DA21D`. *Previous:* `Vyuha_2.99.100_Client_Package.zip` — 10 entries, installer SHA-256 `B89A225D…F14DD4`. Extracted and read: `WHATS_NEW.md` first heading `## New in v2.99.100`; TERMS/PRIVACY/REFUND all `Applies to: Vyuha v2.99.100 and later` dated 2026-08-21; deck carries exactly one version string; grep for `OWNER:`, `macos` and `pine script|tradingview` all return nothing. *Previous:* `Vyuha_2.99.99_Client_Package.zip` — 10 entries, installer SHA-256 `27D8695E…B23004`. **Extracted and read:** `WHATS_NEW.md` first heading `## New in v2.99.99`; `TERMS`/`PRIVACY`/**`REFUND_POLICY`** all `Applies to: Vyuha v2.99.99 and later` dated 2026-08-20 (REFUND carries that line for the FIRST time); deck contains exactly one version string, `v2.99.99`; grep for `OWNER:`, `macos` and `pine script|tradingview` over the extracted ZIP all return **nothing**; the packed `.sig` decodes to `4FF85F3BBE1DA21D`. **This installer is NOT the GitHub release asset** — see the 2026-08-20 DECISIONS entry on the two binaries |
| Unit tests | **1,962 passed / 0 failed** across 134 files — run TWICE on 2026-08-25 (pre-bump `npm run verify` EXIT 0 including the production build, and `npm test` again post-bump so the version-guard tests asserted against 2.99.101). e2e: the `staged-position` spec (extended with the closed-position assertions) passed 2/2 locally, and BOTH Playwright suites passed in CI run 32770571928. *Previous:* `npm run verify` EXIT 0 **2026-08-24**, after fixing the date-frozen sell-flow suite (DECISIONS 2026-08-24). Provenance: the release-session verify of 2026-08-21 was 1,921; the count reached 1,962 at `4fd6bf5` (2026-08-23) via +11 sell-flow, +24 sim, +6 demo-video-copy. Including **both real-file reconciliations running rather than skipping**: Paytm's 414 executions against Paytm's own Realized P&L Detail, and the 1,554-fill Zerodha Console tradebook. That is the proof the pairing rewrite changed no behaviour. (Earlier: EXIT 0 twice on 2026-08-20: once on `b405ad9` as the pre-bump gate and again at `vyuha@2.99.99` after the doc edits and bump. (Earlier context: on `af228b5`; was 1,858/128 at the v2.99.98 tag — +60 from the OpenAlgo adapter, disclosure, route-gate, vault and backup tests). Earlier at the tag: 1,756 → 1,858 = +102 from the new parser, fixture-matrix, isin-symbol and reconciliation tests; the private-file tests skip on CI, so CI's count is lower by those) |
| Simulation | **`tests/sim/` — 24 cases, all green (2026-08-23).** A deterministic 10,028-fill book rendered as Zerodha Console, Dhan GTR, Paytm tradebook, Groww orders, Angel One tax P&L and a generic CSV, through the REAL `detectParser` route: every parser conserves quantity exactly and value to the paisa at 120 / 1,500 / 10k fills, and **all formats agree on the same 4,504 positions** (zero per-symbol mismatches vs Dhan across 40 symbols, same 5 opening sells). Five failures on the way were all the test being wrong — two are now invariant lessons written into the test. **No production code changed.** Upstox deliberately absent (values still INFERRED). DECISIONS 2026-08-23 |
| Load tests | **14 files, EXIT 0 — 34 passed / 1 expected fail** (`npm run test:load`, 57 s, 2026-08-21). The expected fail is B7's standing `it.fails` pin for the double workbook decode. **New: C8 `tests/load/c8-pairing-depth.load.ts`** — written because an import-graph scan found **none of the thirteen existing cases imported `lib/import/pair-legs.ts`**, the hot path for five import sources, rewritten in v2.99.98 five days after the suite was built. It found a real O(n²): three O(lots) scans per sell (full-queue same-day pass, `.some()`+`.find()` inside the oldest-first loop, and a `splice` compaction). Ratios at 4n where linear is 4 and quadratic is 16: **15.89 → 3.70** (one symbol, growing queue) and **13.32 → 4.10** (opening-sell heavy); 50,000 legs on one symbol **775 ms → 63 ms**. Multi-symbol books were never affected (4.19, per-item flat). **Lesson recorded in `tests/load/README.md`: a load suite only covers the modules it imports** |
| e2e | **NOT run locally this session.** The evidence for v2.99.99 is CI run 32380322684, where BOTH Playwright suites (ubuntu + macOS-14) passed on the release commit. Last local run was 45/45 on 2026-08-20 before the OpenAlgo wave |
| Installer | `Vyuha_2.99.101_x64-setup.exe` **34,875,061 B**, SHA-256 `BD605ADFA74D3F51E89CF00472A94D26198B6155F3D568E64BA2C6833DAD943C`. **Freshness proven two ways:** `BUILD_ID` changed `ePhn5BsghJc5jih4X42nT` → **`CofcLc4UjVVKW1EjqUX7O`** (01:13 IST 2026-08-25), and the bundle carries the fix's own literal `Nothing is open on this position` in both the SSR chunk and the client chunk. Both local `.sig` key ids decode to **`4FF85F3BBE1DA21D`** (decoded, not trusted from "✓ signed"). This was a COLD build — `.next/` and `src-tauri/target/` had been deleted in the morning's Google-Drive-backup purge, and both rebuilt from nothing cleanly. *Previous v2.99.100:* `Vyuha_2.99.100_x64-setup.exe` **34,863,579 B**, SHA-256 `B89A225D19DF8EC7DBE3D739699DF2E91696517ED77C1E775556F2852DF14DD4`. **Freshness proven two ways:** `BUILD_ID` changed `KOKnpdVgOsrtwbhlnjiEn` → **`ePhn5BsghJc5jih4X42nT`** (17:05 IST 2026-08-21), and the shipped bundle carries the fix's own code shape — the per-date index and forward-only head pointer are present as `for(;g.head<g.arr.length&&g.arr[g.head].qty<=0;)g.head++` and `for(;s<n.length&&n[s].qty<=0;)s++`, while `.splice(` and `.some(` are GONE from the pairing window. NOTE a marker must survive minification: grepping for the local name `byDate` returns 0 because minifiers rename locals — grep string literals or code shape. Both `.sig` key ids decode to **`4FF85F3BBE1DA21D`**. *Previous v2.99.99:* 34,860,149 B, SHA-256 `27D8695E…B23004`; MSI 57,963,645 B, SHA-256 `068DCA47…57FEC4`. Both `.sig` key ids decode to **`4FF85F3BBE1DA21D`**, byte-identical to `tauri.conf.json` `plugins.updater.pubkey` (decoded from the local `.sig`, NOT trusted from the build's "✓ signed" line). **Freshness proven two ways:** `BUILD_ID` changed `2wW9bxykXfHZipbZHTgP3` → **`KOKnpdVgOsrtwbhlnjiEn`** (19:50 IST 2026-08-20), and the bundle carries `openalgo` (16 files) + `Integrations (advanced)` (3 chunks incl. a client chunk). **The Angel One fix is present in the built server chunk**, minified as `h=L[l]?.needsToken??!0; if(!d.ok||h&&!p.ok)` with `angelone` at `needsToken:!1` |
| Previous | v2.99.98 published 2026-08-20 03:23Z, superseded as `releases/latest` by v2.99.99 at 15:46Z the same day. **Its binary carries the broken Angel One pull** (built from `6e2dd80`) — anyone still on it must update |
| Defender FALSE POSITIVE (2026-08-22) | An installed v2.99.100 was flagged **`Trojan:Win32/Bearfoos.B!ml`, Severity 5** on the owner's machine — the `!ml` suffix is a MACHINE-LEARNING verdict, and it named the shortcuts, uninstall key and startup entry as well as `vyuha.exe`, so it is behavioural, not a content match. **The install had SUCCEEDED first** (17:09) and the flag came at 23:11. **Nothing reproduces on a static scan** at defs `1.457.274.0`: local installer, local `vyuha.exe`, the GitHub-built v2.99.100 installer and the GitHub v2.99.99 installer all scan clean, and a second user installed the same update repeatedly without incident. Assessed as a false positive on a cold unsigned hash. **v2.99.100 stays published** (both paying customers are friends and untroubled; no public download link). **WDSI SUBMITTED 2026-08-22 — all three binaries, IDs recorded here so a lost email is not a lost case** (submitter `ktr.thejesh463@gmail.com`, each "Incorrect detection"): `1_detected_vyuha.exe` → **a34be654-532c-432f-82d4-cb3a8e086c01** (00:47), `2_github_vyuha_2.99.100_x64-setup.exe` → **c622d257-60a3-4b83-8d74-d4b3b430c1fc** (00:51), `3_buyer_zip_vyuha_2.99.100_x64-setup.exe` → **b798193e-af70-4dbb-b5b0-c954a356bec4** (01:01). Status on all three: `Submitted`. **There is no API — status is only readable by signing in to the WDSI portal**, so nothing in this repo can poll it. Each went in as "Incorrectly detected as malware/malicious", detection name `Trojan:Win32/Bearfoos.B!ml`, product Microsoft Defender Antivirus (Windows 11), with an explanation naming the node.exe-sidecar architecture as the likely ML trigger. Three separate submissions because the flagged `vyuha.exe`, the GitHub asset and the client-ZIP installer are three distinct files with independent reputation. Status Pending at submission; expect an automated determination, and note that **empty "Analyst comments" and a greyed-out Rescan button are both normal** for a pending false-positive case. This supersedes the 2026-08-21 deferral, which was correct at the time because no detection existed. **The deadline is the winget merge**, after which strangers install unattended. Full analysis and the code-signing numbers: DECISIONS 2026-08-22 |
| Mirror | ✅ **CREATED AND PUSHED 2026-08-22** — `mirror` → <https://codeberg.org/Thejesh_ktr/vyuha-trade-journal>. Verified: `main` = `5fc2214` on both sides and **61 tags local = 61 tags on the mirror**. GitHub is no longer the only copy of the history — which matters more since the pre-v2.99.98 local release artefacts were deleted on 2026-08-20. Re-run `npm run mirror:push` after every release; secrets cannot travel because git only pushes tracked history. **The repo IS private** — verified anonymously: the page returns 404 (Codeberg hides existence from anonymous users rather than 403) and the git refs endpoint 401. **Auth is OAuth, not a username/token**: Credential Manager holds `git:https://codeberg.org` and `git:https://refresh_token.codeberg.org` both as `OAUTH_USER`, so it refreshes itself. **Expect an occasional "Authentication failed" from an agent session** — agents run with `GIT_TERMINAL_PROMPT=0`, which blocks the token refresh. That is NOT a broken mirror; run `npm run mirror:push` from a real terminal. The manually created `write:repository` token is unused and can be revoked |
| winget | **`scripts/winget-manifest.mjs` was DEFECTIVE and is fixed** (`f05c8ae`). It set `InstallerUrl` to the GitHub asset but hashed the LOCAL build, on a comment claiming they were "identical, since the same build produced both" — they are not. `--sha` is now REQUIRED; without it the script exits 1 printing the `gh release download` + `sha256sum` recipe. **Nothing had been submitted to Microsoft yet, so no bad manifest ever left this machine.** **SUBMITTED 2026-08-20 19:41Z — `microsoft/winget-pkgs` PR [#421585](https://github.com/microsoft/winget-pkgs/pull/421585), "Add ThejeshK.Vyuha 2.99.99", state OPEN.** `Manifest validation succeeded: True` — the hash fix held. **CLA SIGNED by the owner 2026-08-21** (`@microsoft-github-policy-service agree`, no `company=` — sole ownership): the `Needs-CLA` label is GONE, the PR is labelled **`New-Package`**, `mergeable: MERGEABLE`, `reviewDecision: REVIEW_REQUIRED`. **ALL VALIDATION PASSED 2026-08-21** — labels now `Azure-Pipeline-Passed` + `Validation-Completed` + `New-Package`; 11 checks SUCCESS, **0 failures**: stages 01 Pull Request / 02 Manifest / 03 URLs / 04 URL Domain / 05 Manifest Policy / 06 Catalog Content / **07 Installers Scan** / **08 Installation Validation** / 09 Installer Metadata / 10 Validation Completed, plus `license/cla`. The 6 CANCELLED jobs belong to two ASSISTIVE bots (`Missing Dependency Assist`, `Wingetbot PR Triage`) that stand down when there is nothing to act on — they gate nothing. **v2.99.100 SUPERSEDES the submitted version, and that is fine — do NOT open a second PR while this one is open.** Two PRs for one package confuse a volunteer reviewer, and the v2.99.99 release and its asset URL stay live so #421585 remains valid and mergeable. Correct order: let it merge, THEN `wingetcreate update ThejeshK.Vyuha --version 2.99.100 --urls <installer-url> --submit` (no CLA re-prompt; the manifest must still carry the PUBLISHED asset hash, not the local build). **Re-checked 2026-08-22: UNCHANGED since 2026-08-20 20:29Z** — still OPEN, labels `Azure-Pipeline-Passed` + `Validation-Completed` + `New-Package`, 11 checks SUCCESS and **0 failures**, one comment (the CLA agreement). No movement is NORMAL for a first-time package; do not nudge the PR. **Only remaining gate: a community-volunteer moderator must approve** (bot: "check-in policies require a moderator to approve PRs from the community"). Nothing further for the owner to do. **Two side-effects worth keeping:** (a) `07. Installers Scan` is MICROSOFT independently finding no malware in `Vyuha_2.99.99_x64-setup.exe`, matching the local Defender scan — a data point that supported the then-active WDSI deferral (superseded 2026-08-22 — WDSI submitted, see the Defender row); (b) `08. Installation Validation` installed the release asset on a clean Windows VM with none of this machine's toolchains, which is the v2.90.0 failure mode and so PARTIALLY discharges the standing "install on a non-build machine" item — it does not prove the app launches and is usable, only that it installs. Submitted via the device flow (`wingetcreate token --store` → Credential Manager), NOT `--token` on the command line, which the tool itself warns gets logged — an earlier attempt pasted a PAT in cleartext and that token has been deleted and replaced |
| Two binaries per release | The GitHub asset and the local/ZIP installer are **different files** — v2.99.99: **34,861,983 B / `46A3842ADD7B91A65F493330B8FAAEE0A1B06A2DA76A52DBFBA4CB6C74EB4343`** (GitHub, for winget) vs **34,860,149 B / `27D8695E863D3426DE4016C86002C6A148E2F1A1E1457838A11835621BB23004`** (local, in the client ZIP, for WDSI and for buyers). SmartScreen reputation is per hash, so they accrue it separately. DOC_AUDIT rows 15/16/20 |
| Housekeeping (2026-08-20) | ~1.65 GB of stale build artefacts deleted — 28 MSIs older than v2.99.98 plus their `.sig`s, the v2.99.97 NSIS installer, the v2.99.96/.97 client ZIPs, and `release-2.98.0-corrected/` (a resolved Aug-5 incident folder). **v2.99.98 and v2.99.99 are kept in all three artefact classes.** All deleted paths were untracked AND gitignored — verified `git ls-files` returned 0 before deleting. `scripts/measure-slim.mjs` (a spent one-shot measurement) removed. **`scripts/license-revoked.mjs` looks like a typo-duplicate of `license-revoke.mjs` but is LOAD-BEARING** — it is the `REVOKED_IDS` source of truth; do not delete it |
| Housekeeping (2026-08-24) | Repo audit session. Excel-damaged `tests/fixtures/zerodha-tradebook.csv` restored from HEAD (trailing-comma/date-format signature of an Excel re-save — never hand-edit fixtures in Excel). Orphan `scripts/demo-ind7.mjs` DELETED — unreferenced, and it wrote into the LIVE journal (`data/vyuha.sqlite`); `npm run demo` supersedes it (its two `.gitignore` lines went with it). Empty stray dirs removed. **NEW: `npm run backup:drive -- <letter>`** (`scripts/backup-to-drive.mjs`) — one-command full off-device backup: verified git bundle (all branches+tags), `.secrets`, key archive, `.vkb` bundles, `tests/fixtures/private`, client ZIPs, live app data; REFUSES `C:`/`K:`/`T:` (one physical NVMe) and refuses to run while Vyuha is open. Proven: 51 files / 191.3 MB test run, bundle re-cloned with all 61 tags. `tests/readme-claims.test.ts` file-count guard made RECURSIVE (was pinned to top-level `tests/`, blind to `tests/sim/`). **Later same day (cloud-backup pass): ~10.1 GB of regenerable caches deleted** — `.next/` (4.4 GB), `src-tauri/target/` (5.7 GB), `test-results/`, `tsconfig.tsbuildinfo`, and the extracted `release-packages/Vyuha_2.99.99_Client_Package/` folder (35 MB; its ZIP is kept) — all verified untracked (`git ls-files` = 0) before deletion; `git status` clean after. Full-project backup for Google Drive created at `T:\Thejesh\CLAUDE-CODE\Vyuha_Drive_Backup_2026-08-24.zip` (142 MB, 1,608 entries, excludes only `node_modules` + `desktop-dist`; verified to contain `.git`, `.secrets`, `license-private.pem`, ledger, `data/`, private fixtures, all 3 client ZIPs). NOTE: that ZIP holds the PLAINTEXT signing + licence keys — it must live only in a private Drive folder |

**UNCOMMITTED ON `main` — the 2026-08-26/27 live broker-API test wave (release pending as ~v2.99.102).**
The owner ran the first-ever live pulls with REAL F&O fills (Dhan native + a self-hosted OpenAlgo
instance on :5051 fronting Dhan), supervised end to end against the live desktop journal via a dev
server pointed at `%APPDATA%` (`VYUHA_DB_PATH`; vault.key sits beside the DB so saved credentials
decrypt). **1,993 unit tests green, `npm run verify` EXIT 0** on the working tree. Five entries
appended to DECISIONS.md (2026-08-26/27) carry the full story. Found and fixed, each verified live:
(1) **every API puller classified F&O as equity** — Dhan now canonicalises from its stated `drv*`
fields, OpenAlgo from stated exchange + documented compact symbol; **Kite and Angel One remain
DEFECTIVE for F&O** (no real payload to verify against — do not guess-fix); (2) open Dhan positions
now import **already valued** (mark = entry ± stated unrealised/qty; reproduced Dhan's LTPs exactly);
(3) an OpenAlgo row whose identity is corrupt (real case: a PIIND call relabelled `SILVERM…` on NFO)
is **REFUSED with a warning**, and engine charge-refusals return 422 messages, not 500s;
(4) **multiple OpenAlgo instances**: connections are `openalgo:<broker>` rows (legacy id migrated on
GET), UI shows an instance list with per-instance pulls; (5) **risky cross-source collisions block
API commits behind a 409 + confirmation dialog** (found live: a 1-paisa hash near-miss double-counted
a SENSEX option), with an informational note for same-day overlap across brokers. Reconciliation
evidence so far: OpenAlgo↔native to the paisa on all 11 positions; totals match Dhan's own dashboard
to the rupee. **The contract-note reconcile is DONE (2026-08-27, note 14721318): all 9 contracts
match to the 4th decimal, STT exact to the paisa (₹1,222.00), non-brokerage levies −0.081%, and
the engine's 0.15% options STT rate was confirmed CORRECT by the broker's own levy — the OpenAlgo
claim-hold condition is DISCHARGED** (buyer-facing copy may now claim it; none does yet — owner
decides when). **The Angel One real-fills day happened 2026-08-27 (after v2.99.102 shipped):**
11 fills captured raw, the adapter's F&O defect fixed from Angel's STATED fields (its symbol lied
about a real expiry — DECISIONS 2026-08-27), MARGIN verified as Angel's MTF product, 6 trades
committed and verified to the paisa against Angel's own UI (gross −843.72 exact). **2,001 tests,
verify EXIT 0; committed `49e3180` → shipped in v2.99.103. Zerodha/Kite is now the ONLY API puller
with no real F&O payload.** **2026-08-28: OpenAlgo↔Upstox live pull DONE** — a SECOND instance
(:5050, Upstox behind it) added beside the Dhan one on a NEW account `UPSTOX-KR` (id 3): 11 real
fills → 5 trades committed and verified (index options on NSE+BFO under canonical names, PRECWIRE
delivery, **EBGNG as eq_mtf — the OpenAlgo path's first stated-MTF trade**), gross total −135.45
matching Upstox's own UI to the paisa; multi-instance proven live with real money on both
instances. **Upstox contract-note reconcile COMPLETE (2026-08-29, three notes: EQ + MTF + combined
F&O): trades 5/5 to the paisa and fill time; options STT 0.15% confirmed by a FOURTH broker
document; Upstox's own "STT-SQUP" line makes settle-based STT a second broker's practice
(DECISIONS 2026-08-29). Upstox is the THIRD broker fully reconciled.**
**Later on 2026-08-28 — NATIVE Upstox connection built and live-verified → ships as v2.99.104:**
the 4th broker-API pull, on Upstox's **Analytics token** (1-year, read-only by design; requires
the user's IPv4 registered under Apps → Static IPs). Grounded in a captured live payload (11
fills): weekly-symbol canonicalisation verified on three real contracts; `D`/`I`/`MTF` products
(MTF stated); equity ISIN from `instrument_token`; times from `order_timestamp` (the
`exchange_timestamp` field is +05:30 wrong — verified); **the fetch forces IPv4 via node:https**
because api.upstox.com is dual-stack and the Static-IP gate rejects the IPv6 path a default
fetch takes (cost three 401 rounds live). Monthly-format symbols and futures refuse-with-note
(no real payload — the v2.99.98 zero-rows lesson applied). The native pull **exact-hash-deduped
5/5 against the OpenAlgo rows** — which surfaced the new **"nothing new to commit" dialog**
(commit adding 0 rows now lists each already-recorded trade; risky near-misses keep the blocking
dialog; ordinary re-pulls stay silent). README hero: **4 broker-API pulls** (guard test moved in
lockstep; counts 2,019/135). **The 3-year backfill via `/v2/charges/historical-trades` is the
planned v3.0.0 HEADLINE** — the endpoint states strike/expiry/option_type/ISIN per row, but it
fills on settlement lag and this young account returned 0 rows for the full 3-FY window
(2026-08-28); today's 11 trades should be its first rows on 2026-08-29 → capture then, build
grounded, pair via `pairSymbolLegs`. Do NOT build it on zero rows. Angel contract-note reconcile pending when the note arrives — it GATES
the v2.99.103 release (owner's instruction 2026-08-27).

**LAUNCH PLAN (owner, 2026-08-27): public launch as v3.0.0 in ~2 days.** Collaborators/potential
buyers want to see "3.0" before buying, so 3.0.0 ships even if minor issues remain (fixes ride
later releases). Before it: a rigorous full-feature test pass. **REPORTED BUG for that pass, not
yet investigated: UI lag when switching between tabs, appearing from the ~3rd–4th navigation
onwards** (owner observed on the installed app; suspect list for the investigation: accumulating
listeners/intervals on remount, recharts re-render cost, the wallpaper/backdrop layer, dev-only vs
installed behaviour — measure first, DECISIONS records what is found). Launch also needs the
v3.0.0 claims audit and the OpenAlgo advertising decision (hold discharged; copy still silent).
**New: `docs/owner/forms/referral-form.gs`** — pre-purchase referral form (short by design): name,
email, WhatsApp, discovery channel, MANDATORY referral code ("NONE" allowed), plan intent, brokers;
per-submission email names the referrer in the subject, `vyuhaReferralSummary()` prints leads per
referrer/plan — the record that settles influencer payouts. Owner runs it in Apps Script (same
drill as the feedback form), gives each creator a code. **New: `docs/owner/CREATOR_KIT.md`** —
the per-influencer document sent WITH the client ZIP (no separate influencer package — one
installer, one hash, one truth): fill `[[NAME]]`/`[[CODE]]`/`[[FORM_LINK]]`; carries the
pre-approved claims verbatim from audited copy, the NOT-to-say list, the ASCI disclosure
requirement, machine-bound key delivery steps, and the buy flow. It is buyer-adjacent copy —
part of every release's claims audit; macOS and OpenAlgo deliberately absent.
Ops lesson that cost hours: **never run `npm run verify` while the dev server is up** — the build
poisons `.next` and browsers silently serve stale chunks (DECISIONS 2026-08-27).

**SHIPPED IN v2.99.99, SWITCHED OFF — OpenAlgo opt-in integration** (was "unreleased on `main`"
until 2026-08-20; the code is unchanged from `af228b5`, only its release status moved). It rode
along with the Angel One fix because holding it back would have meant holding the fix too. It is
**off on every install**, invisible until enabled, and **named in NO buyer-facing document** —
landing page, brochure, deck, client docs, CHANGELOG and README are all deliberately silent
(owner's call, 2026-08-20). The hold that remains is on the CLAIM, not the code: no copy may say
OpenAlgo works until a live pull is reconciled against a contract note.

*What it is:* a fourth broker-API import path through **OpenAlgo** — third-party, self-hosted,
AGPL-3.0, fronting 35 Indian brokers, of which **7 of Vyuha's 8** (all but Sahi). It gives Groww,
Upstox, Paytm Money and Kotak a same-day pull they have no native path for. Adapter
(`lib/import/api/openalgo.ts`, 20 tests) came from `T:\Thejesh\CLAUDE-CODE\OPENALGO-HANDOFF\VYUHA`
and is **byte-identical to that handoff** so rollback is a clean delete. Its endpoint shape,
today-only behaviour, the documented `quantity: 0.0` sample and the broker list were **re-verified
against OpenAlgo's own docs on 2026-08-20**.

*How it is gated (this is the owner's requirement, not a nicety):* **off on every install**;
`lib/domain/openalgo-disclosure.ts` (pure, 14 tests) holds the versioned what-it-is / what-it-does /
six-risks copy, the gate rule and a loopback check, and is the ONLY source of that copy; the Settings
→ **Integrations (advanced)** switch opens a disclosure dialog and only an explicit accept enables it,
stamping `OPENALGO_DISCLOSURE_VERSION`; **the acceptance is written to the Audit Log**; the **server**
applies the same gate on save and pull (**403**), so a hidden tab is never the only defence; the
Import tab does not exist until enabled; a **non-loopback host warns before saving**. Migration
**0049** adds `openalgo_enabled` (NOT NULL false) + `openalgo_ack_version`; both are
`SETTINGS_MACHINE_COLUMNS` and excluded from the settings baseline, so **a restore never enables an
integration or inherits someone's consent** (pinned by a forged-envelope test).

*Two defects found and fixed on the way, both worth knowing:*
1. **Angel One's live API pull has been broken for every user since v2.99.80** — `encryptSecret("")`
   produces `venc:1:<iv>::<tag>`, whose empty ciphertext segment `parseVaultString` rejects, and the
   pull refused on `!tokenRead.ok` before dispatching. Angel One is the only shipped
   `needsToken:false` broker. The guard now checks a token only where one is collected;
   `tests/vault.test.ts` pins the trap. **The fix SHIPS IN v2.99.99** (tagged 2026-08-20) — verified
   in the source at `app/api/import/broker/route.ts:260` and in the built bundle, where the minified
   guard reads `h=L[l]?.needsToken??!0; if(!d.ok||h&&!p.ok)` with `angelone` at `needsToken:!1`.
   **CONFIRMED AGAINST THE LIVE BROKER 2026-08-20 16:32 IST by the owner, on the published
   v2.99.99 build** — the connection reports "connected" and a Pull & commit returned
   *"Committed — 0 added, 0 duplicates skipped. Angel One returned no fills"*. That message is the
   SUCCESS path: it means the vault read, the `needsToken` guard, the TOTP-minted unattended login
   and the trade-book request all ran, and the book was simply empty on a day with no trades. The
   broken build could never reach that point — it refused with "the saved credentials cannot be
   read" before any network call. **DOC_AUDIT row 18 is satisfied for this release.** Still NOT
   exercised: an Angel One API pull carrying ACTUAL FILLS — row parsing, charge computation,
   product derivation and de-duplication on that path remain unverified until a trading day.
2. **My own regression, caught by the suite:** `openalgo_enabled` is the first NOT NULL column in the
   backup redaction list, and redaction wrote `null` → the restore INSERT violated the constraint and
   `restoreDatabase` returned `{ok:false}` (9 backup round-trip tests). Fixed with
   `settingsMachineBlank()`; both properties now pinned in one test.

*Not verified:* no live OpenAlgo instance was run — the pull path, the repair count on real rows,
whether OpenAlgo's "Kotak Securities" is Neo or legacy (ANSWERED 2026-09-25: Neo — research R8 §2 #46), and the dialog's rendered appearance are all
INFERRED. DECISIONS.md carries three entries dated 2026-08-20 for the above.

*CI on this wave:* **green on `f2c375a` — all 5 jobs, incl. Windows and BOTH Playwright e2e jobs
(ubuntu + macOS)** — run 32366386859, no rerun needed. Locally e2e was last run 45/45 before the
wave; CI's two suites are the post-wave evidence.

**v2.99.98 content (all verified 2026-08-20 — broker-integration wave, real files):** the owner
supplied real exports (gitignored in `tests/fixtures/private/`): Paytm Money tradebook (414 executions)
+ Equity P&L (`.xls`, 3 sheets, 124 realised lots), Zerodha Console tradebook (1,554 fills) + Console
P&L (53 rows), and three Upstox reports with ZERO data rows (schema-only). **No API client details were
supplied** (the Kite path is unchanged; Upstox API was offered and deferred — not built). Findings and
fixes: (1) both tradebook parsers aggregated a whole file per symbol and booked `sell − buy` — ₹2.17 Cr
(Paytm) / ₹31 L (Zerodha) of fabricated gain on sells of pre-window holdings → both now pair per
scrip-day through `pairLegs`; (2) `pair-legs.ts` learned **same-day first, then FIFO, opening inventory
as the oldest lot** from Paytm's own lot statement (which is charge-inclusive) — 47 of 52 in-window
scrips now agree within ₹25, closed net ₹12,34,049 vs Paytm ₹12,51,954 (−1.4%), residual = 3,200
shares of opening inventory the tradebook cannot see; (3) Paytm: product from the scrip-day STT/stamp
signature, six charge components apportioned (conserved to ₹0.16), numeric `Script` codes resolved by
ISIN at commit (instruments table → bundled NSE map → keep code + note; 20 of 66 resolve from the
bundled map), `sourceRows`; (4) Zerodha: Console preamble, serial dates, `Order Execution Time` for fill
times, 1,554 fills → 28 positions (15 closed / 2 open / 11 opening-sell), fingerprint weights 0.5/0.55
so neutral filenames route (0.75 / 0.70), Console P&L zero rows skipped — the Console P&L on disk is a
different period, so it could not reconcile the tradebook; (5) Upstox: A1 legal-name fingerprint,
header rows 11/22, `Trade Time`, `Buy/Sell Date`, `Buy/Sell Amt`, `Total PL`, `Speculation`→intraday —
layouts VERIFIED, values INFERRED; ledger has no header, not claimed; (6) seven schema-only redacted
fixtures (scratch transform + leak scan) in the matrix test under neutral filenames, a private replay
block, `tests/private-reconciliation.test.ts`; docs: `BROKER_FORMATS.md`, four DECISIONS entries
(2026-08-20), CHANGELOG, README, client docs, deck, landing/brochure pills, standalone rebuilt.
**Not done / not verifiable here:** a contract note (none supplied — Paytm's lot statement was the
reference); Upstox values; install on a non-build machine; winget + WDSI; publishing the drafts.
An early DRAFT of `lib/import/api/openalgo.ts` appeared untracked in the tree during that session
and was parked outside the repo so the v2.99.98 tree was exactly what shipped. **Superseded:** the
refined version from `T:\Thejesh\CLAUDE-CODE\OPENALGO-HANDOFF\VYUHA` (20 tests) was committed on
2026-08-20 in `af228b5`; the parked draft is obsolete and can be discarded.

**v2.99.97 content (all verified 2026-08-15):** installer node.exe lock fixed (`stop_sidecar()` on
Destroyed / ExitRequested / Exit / before update; NSIS pre-install/pre-uninstall hooks stop only
processes under `$INSTDIR`); every buy CTA opens `components/system/buy-dialog.tsx` (WhatsApp
+91 73936 73714, copy buttons) because the webview blocks external `_blank`; Settings → License
pills open the plan card; **Appearance**: `lib/domain/appearance.ts` → inline literal tokens on
`<html>` (`app/layout.tsx`), tint intensity 0–100, panel style flat/soft/luxe/glow, 9th skin
`custom` (7 fields × dark/light, WCAG badges), wallpaper upload (`app/api/appearance/wallpaper`,
`<data>/wallpaper/`, outside backups) with scrim slider; migration **0048**.

**Sales-assets pass (2026-08-15, after v2.99.97, docs-only — no release):** 22 screenshots
regenerated from synthetic fixtures by `scripts/retake-screenshots.mjs` (skin-royal.png deleted;
new: trades, options-journal, risk, settings-appearance, custom-theme, skin-lime/rose/ember);
`docs/sales/landing-page.html` gained a hero "why it wins" strip, a 10-shot gallery with
lightbox, a "Make it yours" skins section, a Features-vs-cost 3-column summary above the
comparison table, and a creators line — all copy derived from `lib/domain/pricing-comparison.ts`;
standalone rebuilt (5.7 MB, gitignored — the fallback attachment). **Landing page is LIVE:
https://thejesh-k463.github.io/VYUHA-LOG/** (GitHub Pages, `main:/docs`, `docs/index.html`
redirect → `sales/landing-page.html`; verified 200 on root/page/images; redeploys on every push
to `main`). `docs/owner/ZERODHA_PROPOSAL.md` — email to Kite Connect/partnerships + X thread/DM
to the Kamaths proposing a consent-based read-only feed. Next-session prompt:
`docs/SESSION_PROMPT.md` § "Next session — ready-to-paste".
`docs/owner/CREATOR_OUTREACH.md` — WhatsApp/email/X proposals, creator FAQ, review-key runbook
(offer = free lifetime key only). README brought current (badges 1,756 tests / 45 e2e flows in
17 specs, nine skins, Trades columns, Appearance, buy dialog, sidecar log, load-tested line,
PDF not an importer) and guarded by `tests/readme-claims.test.ts` (10 tests). Load tests **13 of
13 built**. Not done: install-on-non-build-machine; winget + MS submission
(`docs/owner/WINGET_AND_SMARTSCREEN.md`); key backup (`license-backup.mjs`); publishing the v2.99.97 draft.

**Monetisation pass (2026-08-19, docs-only):** README "Why Vyuha?" block reordered newest-first with a
`Now: v2.99.97` line and v2.99.93/94/95 notes added (guarded by `tests/readme-claims.test.ts` ordering
assertions); repo-wide staleness audit done. New owner kits: `docs/owner/RAINMATTER_APPLICATION.md`
(draft answers for Rainmatter's startup Google Form — pitch deck still to be built),
`docs/owner/CLIENT_FEEDBACK_FORM.md` (24-question client form spec), Zerodha contact map in
`ZERODHA_PROPOSAL.md` §0 (talk@rainmatter.com is the Kite Connect business address). GitHub
capacity incidents (Aug 2026) assessed: no code risk; mitigations = local repo + release copies +
key backup; a mirror remote is optional. Follow-up 2026-08-19: `docs/owner/RAINMATTER_DECK.pdf` built (14 slides,
1.15 MB, `docs/owner/pitch-deck/deck.html` + `build-deck.mjs`; owner placeholders [[N licences]], [[₹ amount]],
[[YOUR NAME]]/[[EMAIL]] remain); `docs/owner/forms/client-feedback-form.gs` creates the client Google Form;
`npm run mirror:push` / `npm run release:archive -- <dir>` + `docs/owner/RELEASE_RESILIENCE.md` (owner must still
create the mirror repo, run the archive, and run `license-backup.mjs`). Form script now also links a responses Sheet,
emails the owner per submission with running plan totals, and has `vyuhaSummary()` (not executed here — one test
submission by the owner will prove it).

**Owner's open to-dos (as of 2026-08-24):** *(v2.99.100 published 2026-08-21 16:30Z — closed.)* **do NOT open a winget PR for 2.99.100 while #421585 (v2.99.99) is open** — let it merge, then `wingetcreate update` (re-checked 2026-08-24: still OPEN, validation passed, awaiting a community moderator) · **WDSI: SUBMITTED 2026-08-22 for all three v2.99.100 binaries** — the 2026-08-21 deferral is superseded (see the Defender row for the three case IDs); check the portal for determinations · **install on a non-build machine** (partially discharged by winget's `08. Installation Validation`; app-launch unproven) · **An Angel One pull carrying REAL FILLS** — the empty-book path is proven, the row-parsing path is not; **and its F&O classification is a known defect until a real F&O payload arrives** (DECISIONS 2026-08-26) · **OpenAlgo live pull DONE and CONTRACT-NOTE RECONCILED (2026-08-27, −0.081%, STT exact) — the claim-hold is discharged; adding OpenAlgo to buyer-facing copy is now the owner's call** (deliberately NOT done in v2.99.102, which ships fixes only) · cut the release (v2.99.102) carrying the 2026-08-26/27 wave · fill the deck chips and submit the Rainmatter form ·
email talk@rainmatter.com + X thread (ZERODHA_PROPOSAL.md) · run the Apps Script, send the form link with each sale ·
`npm run release:archive` to a drive · **fill the four `[[placeholders]]` in `docs/owner/pitch-deck/deck.html` and REBUILD `RAINMATTER_DECK.pdf`** (the committed PDF was built 2026-08-19 and shows them) · supply the broker **API client details** (the Paytm/Zerodha/Upstox FILES were delivered and verified 2026-08-20; only the API credentials remain).

*(Closed 2026-08-21/22 — do not reopen: the mirror repo EXISTS and is pushed; `license-backup.mjs` has been run AND restore-tested with an off-device copy; the refund/terms sign-off is COMPLETE (`REFUND_TERMS_SIGNOFF.md` carries every answer, jurisdiction deliberately left as "the laws of India"); winget was submitted as PR #421585; WDSI was submitted for all three v2.99.100 binaries.)*

**v2.99.96 content (all verified 2026-08-15, commits `99581e6`…`e889645`):** Trades table Qty /
Invested (MTF own-% from `buyValue − mtfFundedAmount`, never invented) / Entry / Exit replacing
Buy/Sell values (`lib/domain/trade-columns.ts`, 15 tests); Options Seller Journal KPI drill-downs
via `KpiCard detail` + outcome-mix recharts bar; **8 skins** (`luxe, mono, tape, sapphire,
aurora, lime, rose, ember` — ice/royal retired → sapphire via `asSkin`; surface tints;
hex-distinctness test); sidecar console hidden (`CREATE_NO_WINDOW`, log at
`<data_dir>/logs/sidecar.log`); load-test batch 2 with five fixes (numbers in DECISIONS.md
2026-08-15); `scripts/license-upgrade.mjs` (annual→lifetime full credit), `license-issue.mjs
--save-dir`, `license-backup.mjs` (AES-256-GCM); SKU labels + landing FAQ no longer mention
indicators; TERMS/PRIVACY apply-to guarded by `tests/client-docs-version.test.ts`;
`docs/owner/{REFUND_TERMS_SIGNOFF,WINGET_AND_SMARTSCREEN,DOC_AUDIT}.md`.

**v2.99.95 content (all verified 2026-08-15):** launch-offer anchors ₹13,000/yr and ₹35,999 are
COMMITTED 2027-01-01 list prices (end date deliberately not in-app; DECISIONS.md 2026-08-15 ×2,
MONETIZATION_PLAN §2). Savings derived AND FLOORED via `offerPct()`: **23% / 16%** — the
requested 30%/20% did not survive division, and a review pass caught 17% as a round-UP of
16.67%. `featured` = lifetime. New `lib/domain/pricing-comparison.ts` +
`components/system/pricing-comparison.tsx` (7 competitors, sourced 2026-08-15, † =
third-party-sourced). Roadmap copy: "every future upgrade at no extra cost — exciting, useful
features on the roadmap" (owner chose to drop the "planned, not yet shipped" label; "roadmap"
itself carries the future tense). v3 mark + favicon replaced the retired flat tile on
landing/brochure/deck; the deck's long-standing stray `</div>` was removed (tag-balance
verified). REFUND_POLICY gained the owner-discretion/tampering note (small text, literal \*…\*).
macOS selling removed everywhere — see §7.5 for the re-add map.

Code volume (excluding `src-tauri` vendored Rust deps):

| Area | Files | KLOC |
|---|---|---|
| `lib/` | 164 | 25.1 |
| `components/` | 110 | 16.4 |
| `app/` | 91 | 8.5 |
| `tests/` | 154 | 22.9 |
| `e2e/` | 18 | 1.6 |

Product surface: **43 screens**, 7 brokers' MTF lists (10,501 per-stock margins bundled),
6 auto-detected broker importers + PDF + generic column mapper, and **3 live broker APIs advertised
to buyers** (Kite, Dhan, Angel One) — plus a 4th, OpenAlgo, which ships in the v2.99.99 binary
**off by default and undocumented outside the app**. Angel One's pull was BROKEN in every shipped
build from v2.99.80 to v2.99.98; **fixed in v2.99.99 and CONFIRMED against the live broker**
(2026-08-20 16:32 IST — connected, authenticated unattended via TOTP, trade book returned empty on a
non-trading day). Source: `app/api/import/broker/route.ts:260`.

---

## 3. Where the answer lives — read this before opening files

Routing table. Going straight to the right file is the single biggest accuracy *and*
cost win in this repo.

| Question | File |
|---|---|
| Can I change this? What will it break? | **`AGENTS.md`** — 10 invariants + conventions. Read before ANY code change. |
| Why is this constant/threshold what it is? | **`docs/DECISIONS.md`** (≈ 1.11 MB on 2026-10-04 — grep `^## 2026-`, never read whole; dated entries, NEWEST AT THE END since the 2026-09-04 v3.8 reconciliation, except the v3.9 W2 entry under the header) |
| What shipped, when, and what broke | **`CHANGELOG.md`** (289 KB on 2026-10-04; one section per release, newest at top) |
| What does the product actually do / feature copy | `README.md` (118 KB on 2026-10-04) |
| A broker file's exact columns + fingerprint | `docs/BROKER_FORMATS.md` |
| What can be imported at all | `lib/import/registry-meta.ts` — **the only source of truth** |
| Licensing, keys, revocation, refunds | `docs/owner/LICENSE_OPERATIONS.md` |
| Pricing, packaging, launch plan | `docs/owner/MONETIZATION_PLAN.md` |
| Signing, notarization, SmartScreen | `docs/owner/CODE_SIGNING.md` + `AGENTS.md` § Desktop build |
| What a buyer receives | `docs/client/` |
| How do I open a new session here? | **§0 START HERE** (top of this file), then its read order: today (v5.0) `VYUHA/LIVE-DESK-RESEARCH/29-V500-BUILD/00-WAVE-PLAN.md` (its §7 / §8 override its draft) and `28-V500-WEB/QTABLE-v500-web.md`; v4.9.0 history = `VYUHA/LIVE-DESK-RESEARCH/26-V490-V500-PLAN/` — `SESSION-44-SCRATCHPAD.md` (the owner's words at its top), `PLAN.md`, `AUDIT/`, `W0`…`W3-BUILD-REPORTS/` (v4.8.0 = `24-V480-BUILD/` with its `00-SPEC-PLAN.md` + `SESSION-LOG.md`; v4.6.0 / v4.7.0 = `22-V460-BUILD/`). `VYUHA/LIVE-DESK-RESEARCH/NEXT-SESSION-CONTINUATION.md` is HISTORY (superseded 2026-09-24, banner at its top). `docs/SESSION_PROMPT.md` keeps the standing RULES (its ready-to-paste block is superseded, banner at its top) |
| What v3.8 / v3.9 built and why (history) | `docs/V380_BUILD_PLAN.md` — shipped as v3.8.0 (2026-09-04) and v3.9.0 (2026-09-05); banner at its top |
| The older session openers (history, never paste) | `docs/prompts/NEXT_SESSION_V380.md`, `NEXT_SESSION_V390_V400.md`, `NEXT_SESSION_V391_V400_LIVEDESK.md` — every one carries a supersession banner |
| What v3.9.1 / v4.0 "Live Desk" was planned from | `T:/Thejesh/CLAUDE-CODE/VYUHA/LIVE-DESK-RESEARCH/00-INDEX.md` — research pack (its "next step" lines are history); `06-ANSWERS.md` holds every owner ruling up to v4.5.0, newest table LAST — binding, never re-ask; the v4.6.0/v4.7.0 rulings are the spec's §0 table (06-ANSWERS carries a pointer section) |
| What is already built vs still left (so nothing is redone) | From v4.6.0: **`docs/LEDGER.md`** (in the repo; tagged [LESSON]/[FIX]/[UPGRADE]/[RESEARCH]/[DECISION] rows; owner ruling R1, 2026-09-24) + §0's pickup table. `VYUHA/LIVE-DESK-RESEARCH/09-BUILD-LEDGER.md` (owner ruling Q3) is the ledger up to v4.3.0 — history, banner at its top |
| v5.0 web application: evidence, rulings in conflict, open questions | **`VYUHA/LIVE-DESK-RESEARCH/28-V500-WEB/QTABLE-v500-web.md`** first, then `01-RULINGS-CONFLICT.md`, `21-ARCHITECTURE-OPTIONS.md`, `30-SKEPTIC.md`; answers in DECISIONS 2026-12-10 (session 45) |
| v5.0 build plan: waves, file ownership, breakers, owner steps | **`VYUHA/LIVE-DESK-RESEARCH/29-V500-BUILD/00-WAVE-PLAN.md`** (§7 skeptic corrections and §8 owner answers override the draft), `01-ORIGIN-LOCK.md`; DECISIONS 2026-12-10 (session 45, the plan) |
| What v4.9.0 built, and the owner's rulings for it | **`VYUHA/LIVE-DESK-RESEARCH/26-V490-V500-PLAN/PLAN.md`** + DECISIONS 2026-12-09 (×3) and 2026-12-10; the audit and fix wave in `26-V490-V500-PLAN/AUDIT/`. |
| What v4.8.0 build, and the owner's rulings for it | **`VYUHA/LIVE-DESK-RESEARCH/24-V480-BUILD/00-SPEC-PLAN.md`** §0 (S1–S7, binding), §1 (waves), §2 (what the release copy must say); `X1-REVIEW-2026-10-05.md` and `FIX-A-REVIEW-2026-10-05.md` beside it are binding over their designs; `AUDIT-UNION-v480.md` is the release audit's findings |
| What v4.6.0 / v4.7.0 build, and the owner's rulings for them | **`VYUHA/LIVE-DESK-RESEARCH/22-V460-BUILD/00-SPEC-PLAN.md`** §0 (binding) and §2–§3 (waves); `research/R0–R4` beside it are the evidence — where research disagrees with the spec's §0, §0 wins |

`decision-log` (append a measured fact) and `prove-it` (verification before claiming
done) are the **GLOBAL** skills at `C:\Users\theje\.claude\skills\` — there are no project
copies (verified 2026-09-05). The project-scoped skills in `.claude/skills/` are `release`,
`vyuha-verify`, `vyuha-status`, `vyuha-audit` and `vyuha-ambition`. Use them.

---

## 4. Architecture — the shape that makes the maths testable

```
app/         Next routes, one folder per page, plus /api
components/  UI grouped by feature
lib/
  engine/    charges, classification, rate tables — PURE (no DB, no React)
  analytics/ every report's maths        — PURE (no DB, no React)
  import/    one parser per broker file, pairing, product inference
  risk/      position sizing, limits, margin
  queries/   the ONLY layer touching the database (server-only)
  domain/    shared constants and vocabulary
drizzle/     migrations, applied in order at startup
src-tauri/   Rust desktop shell
```

The rule that keeps it honest: **`lib/analytics/*` and `lib/engine/*` import neither the
database nor React.** Any reporting bug reproduces in three lines with no browser and no
fixture DB. Write maths there, unit-test it, then wrap it for the UI.

**Stack:** Next.js (React Compiler on), Tailwind v4, Drizzle + better-sqlite3, Tauri, vitest,
Playwright. Desktop DB lives in `%APPDATA%/in.vyuha.tradejournal`.

**Verify with `npm run verify`, never just `npm test`** — typecheck+lint+test all pass on
code that cannot be *bundled*, because client components import `lib/license.ts` and a
`node:` import in that graph only fails at `next build`.

---

## 5. What has been built — the arc

Detailed notes per release are in `CHANGELOG.md`. This is the shape of it.

**v1.x → v2.50 — the journal and the engine.** Core journal, charge engine reading rates
only from `charge_config`, pure analytics layer, staged positions, playbooks, backup/restore.
Licensing introduced from v1.16.

**v2.60 → v2.90 — product and vendor infrastructure.** Tier gating (v2.80), vendor control
(v2.86), tax stack, portfolio intelligence, free-vs-paid comparison (v2.96), safety-net
proving and the last mile of the tax stack (v2.98). `v2.90.1` was a **critical** fix: the
v2.90.0 installer ran on no machine but the build machine.

**v2.99.0 → v2.99.20 — platform and fit.** macOS support and the seller journal growing up
(v2.99.0), the व mark and readable tables (v2.99.5), file-in/typing-out (v2.99.6), sector
one-click and edge-by-theme (v2.99.7), broker-aware MTF (v2.99.8/9), the app fitting the
trader (v2.99.20), 7-day trial (v2.99.10).

**v2.99.30 → v2.99.60 — import breadth, scale, forensics.** Import from any broker + a new
skin (v2.99.30), calculator memory and self-importing exchange files (v2.99.40), the forensic
pass (v2.99.45), **built for the ten-thousand-trade book** (v2.99.50), fewer questions asked
and none twice (v2.99.55), one shared language across every screen (v2.99.60).

**v2.99.70 → v2.99.94 — trust, security, commerce.** Three skins and reflexive chrome
(v2.99.70), file self-proving + forgiving delete (v2.99.75), price as positioning (v2.99.76),
**the account boundary enforced everywhere** (v2.99.77), **secrets at rest — envelope
encryption, DPAPI-wrapped on Windows, no new dependency** (v2.99.80), **the first broker that
connects itself every morning: Angel One unattended via TOTP** (v2.99.90), **remote
revocation — the list travels down, nothing travels up** (v2.99.91), a release pipeline that
actually works (v2.99.92), five load-only defects of which two lost data (v2.99.93), and
renewal notice + retiring four claims that were not true (v2.99.94).

---

## 6. Bugs and issues fixed — by theme, with the lesson

The lesson matters more than the fix; each of these is now guarded by a test or an invariant.

**Import correctness.** A Groww order history imported as Zerodha and was priced at Zerodha's
rates — `detectZerodha` scored a filename word plus generic shape. Rule now: *a broker-named
parser must see the broker's NAME or an in-content fingerprint before claiming a file*; shape
is not evidence. `tests/import-detection-matrix.test.ts` pins a cross-broker refusal matrix
against redacted real exports. Dhan's "73 rows, 0 trades" was investigated and the import was
found **innocent**. Copy drift (screen advertised three brokers, code read five) is now
prevented by generating the dropzone hint from the registry.

**Data loss and recovery.** Delete now writes a snapshot first and *aborts if it cannot*.
Restore leaves the journal intact on any failure — attachments staged before the transaction,
table swap in one transaction, directory swapped only after commit. Backup thumbnails survive
a restore; whole-account delete stopped throwing.

**Scale.** The ten-thousand-trade book drove a slim projection + row virtualization on
`/trades`; cross-source import candidate bucketing took **8,003 ms → 20 ms** on a heavy book;
a 10-second page and an unprotected staged rebuild were fixed in v2.99.93.

**Account isolation.** Every account-scoped read goes through `getSelectedAccountId()`. A
query that forgets it merges two books into one tax pack **and nothing on screen looks
broken** — which is why `tests/account-isolation.test.ts` reads `account_id` columns out of
SQLite and fails on any table that gains one without a scoped read. "0 is a view, not a
place": the aggregate selection can never receive a write.

**Security.** Envelope encryption for credentials at rest, DPAPI-wrapped on Windows, no new
dependency. A broken vault refuses to save rather than store in the clear. Remote revocation
ships downward only. Pasting a 6-digit TOTP code where the secret belongs is caught at save.

**Release pipeline.** The desktop build ran every step twice. Installers shipped frozen at an
old version across v1.12–v1.20 — hence the rule to confirm `desktop-dist/.next/BUILD_ID` is
fresh and grep the bundle for a marker of the newest feature. Node pinned to 22.17.0; Windows
now tested BEFORE tagging; CI refuses to bless an incomplete release. The revocation list's
own release **must be a PRERELEASE** or it steals `releases/latest` and kills auto-update.

**Lockfile.** A plain `npm install` — no flags, fully installed tree — deterministically
prunes vitest's nested `esbuild@0.28.x` and 26 `@esbuild/*` entries, breaking `npm ci` on
every platform. Adding a dependency requires the hand-merge procedure in `AGENTS.md`.

**UI correctness.** A synchronous `setState` in a `useEffect` broke the Trades filter outright
under the React Compiler, with no error anywhere — derive, never state-sync. Server actions
remount sibling client components and silently reset their state, so settings/editor writes
use route handlers + `fetch` + `router.refresh()`. Tailwind v4 theme overrides must sit inside
`@layer base` or Lightning CSS drops them. A drag grip inside a `<th>` silently renamed the
column for screen readers. Contrast floors were re-measured (row separators need ~1.48:1, not
the handoff's 1.12:1; light-theme gold is `#8f6207`).

**Charts.** Anything reaching paper stays on recharts — canvas rasterises draw-time colours
and prints a dark chart on a white page. lightweight-charts renders an **invisible series with
no warning** if handed `color-mix()`, `oklch()` or an unresolved `var()`; chart tokens must be
literal colours, asserted by `tests/skin.test.ts`.

---

## 7. Live hazards — check these before a release

✅ **FIXED in v3.8.0 (in audit) — Paytm pairs on ISIN with the charge signature deciding product; owner's book 804 → 793 positions, opening sells 72 → 38 (the SME allotments), migration 0059 re-keys the hashes, and a broker-scoped remove lets the book be re-imported clean.** Original hazard, kept for the record:
⚠ **LIVE ON THE OWNER'S BOOK UNTIL v3.8 SHIPS — a Paytm tradebook splits 35 securities in two.**
Paytm switches its `Script` column from ticker to numeric BSE code mid-window and
`paytm-tradebook.ts` keys pairing on the raw cell, not ISIN → 17 securities show a phantom open
buy AND a phantom "sale with no purchase" (72 unpriced sales on screen; 38 are genuine SME IPO
allotments). Net P&L is NOT inflated (an unpriced sale carries −charges only) but the banner
saying the sale "is already counted in Net P&L" is false. Also 34 same-day round trips are booked
as delivery that the file's own charges prove intraday (49 others are genuinely CNC — follow the
signature, not the calendar). Fix + `dedupHash` migration = v3.8 WS1. DECISIONS 2026-09-03.

✅ **FIXED in v3.8.0 (in audit) — the Client-ID box no longer blocks a re-save (server keeps the stored key), All-accounts save names its account with no default pick, and the uncommitted hydration fix in `broker-connect.tsx` is guarded by `tests/import-hydration-guard.test.ts`.** Original hazard, kept for the record:
⚠ **Dhan PIN+TOTP cannot be enrolled from the installed app's form without typing the Client ID.**
`1112…••••` is a masked placeholder; the field is empty and the save gate is `!apiKey || …`. The
09-02 live verification ran on the DEV DB, never the desktop one. Workaround: type the full Client
ID in the per-account view (NOT All-accounts — a save there creates a second Dhan row). Proof of
enrolment = the ghost "Remove PIN + TOTP enrollment" button + a pull succeeding with the token
empty. Fix = v3.8 WS3.

✅ **FIXED in v3.8.0 (in audit) — `NSIS_HOOK_PREUNINSTALL` names journal + licence and copies them to `Documents\Vyuha-backup-<date>` before any delete; BUT the v3.7.1 → v3.8.0 upgrade runs the old unguarded uninstaller once, so the release note says "leave the box unticked".** Original hazard, kept for the record:
⚠ **The NSIS "Delete the application data" checkbox appears mid-upgrade and wiped the owner's DB
and licence key.** Keys are recoverable in full from `license-ledger.jsonl`
(`scripts/license-list.mjs <keyId> --full`) — copy back, never re-mint, never revoke. Three docs
claim uninstall never deletes data (false if ticked). Fix = v3.8 WS6. Set `VYUHA_KEY_ARCHIVE_DIR`.

✅ **The stale `updater-private.key` was DELETED on 2026-08-14.** The repo root now holds no
signing key, and `.secrets/vyuha-updater.key` (348 bytes) is the only one left on disk.

Evidence gathered before deleting, worth keeping because it is the procedure to re-run if a
copy ever reappears from a backup:

- `tauri.conf.json` → `plugins.updater.pubkey` decodes to **`4FF85F3BBE1DA21D`**.
- **All 31 `.sig` files on disk** — every MSI and NSIS bundle from v2.98.0 through v2.99.94 —
  carry key id `4FF85F3BBE1DA21D`. A minisign signature stores its key id in cleartext, so
  this reads without any password.
- `scripts/tauri-build.mjs:35` resolves **only** `.secrets/vyuha-updater.key`. Since every
  artifact it produced is signed `4FF85F3BBE1DA21D`, that file *is* the live key.
- A repo-wide grep found **nothing** — no script, workflow or config — reading
  `updater-private.key`. Only prose warnings referenced it.
- The two key files differed (SHA-256 `5CDFA6BD…` vs `2AEE211C…`), so the deleted one was not
  a copy of the live key.

The deleted key was from the v2.91.0 rotation (old id `8FFAF1B491EAD2F0`) and had **negative**
value: signing with it produced a `.sig` the build reported as valid **while every installed
copy rejected the update** — which is what it did to v2.98.0. A session transcript claimed it
had already been "moved out of the repo root to `~/VyuhaKeys`"; it had not. If it reappears,
delete it again rather than keeping it "just in case".

**The rule that outlives it: verify a release by decoding the signature's key id, never by
trusting "✓ signed".**

✅ **PDF parser — checked 2026-08-14, NOT a defect, no action needed.** It returns `trades: []`
**by design**: `lib/import/registry-meta.ts:37-42` labels it *"PDF statement — reads the text,
does not import trades"*, with a comment recording that no broker PDF layout has been calibrated
and that it was previously mis-sold beside the six real parsers. It still exports
`detectBrokerFromText`, consumed by `lib/import/detect.ts`, and `tests/import-registry.test.ts`
pins the behaviour. A session transcript flagged this as a dead parser left registered — that
reading was wrong. **Do not delete it.**

✅ **Paytm Money's parser is now VERIFIED on a real 414-execution export and reconciled against
Paytm's own Realized P&L Detail (2026-08-20, DECISIONS.md):** 47 of 52 in-window scrips within ₹25,
closed net within 1.4% of the broker, charges conserved to ₹0.16. No contract note was supplied — the
lot statement was the reference; a contract note for one day would still be a useful spot check of the
per-execution charge rows.

⚠ **Never let npm rewrite `package-lock.json`** — see §6 Lockfile.

✅ Secrets hygiene is clean: `license-private.pem`, `updater-private.key`, `.secrets/` and
`license-ledger.jsonl` are all gitignored **and untracked** (verified).

---

## 7.5 HISTORY — macOS was not sold 2026-08-15 → 2026-11-19 (SUPERSEDED: macOS is sold since 2026-11-19 — DECISIONS 2026-11-19 "STATE row 23"; guard `tests/platform-copy.test.ts`; START_HERE now lives in `scripts/lib/client-package.mjs`)

macOS selling copy was removed from every buyer-facing surface; the Mac builds themselves,
CI matrix, and technical platform code are untouched. **To sell macOS later, restore copy at:**
`docs/sales/landing-page.html` (hero pill, pricing footnote, move-machines FAQ, footer);
`docs/sales/brochure.html` (hero pill, contact block); `docs/client/GETTING_STARTED_DECK.html`
(title chip, install step 1, data-path line); `docs/client/README.md` (feature rows);
`docs/client/INSTALLATION_GUIDE.md` (Platform bullet, download step);
`scripts/build-client-package.mjs` (START_HERE "Honest security boundary" fingerprint list);
root `README.md` (platform badge, install table, Gatekeeper note, universal-binary note).
Kept as-is: historical changelog facts, `lib/machine-id*`/vault darwin code, `.github/workflows`
release matrix, `docs/owner/*`. Before re-adding, check notarisation in
`docs/owner/CODE_SIGNING.md` — the unnotarised "developer cannot be verified" prompt was part of
why selling stopped.

## 8. Open work and future upgrades

> ⛔ **BACKLOG AUDIT 2026-09-16** (`LIVE-DESK-RESEARCH/19-BACKLOG-RESEARCH-2026-09-16/99-STALE-DUPLICATE-CONTRADICTION-AUDIT.md`, every row with git evidence; the twelve research packs are indexed in that folder's `00-INDEX.md`): **18 lines in this section describe SHIPPED code** (six-sevenths of §8.0 shipped in v3.9.0 — the broker-truth reconciliation screen, the Paytm Realized P&L Detail parser, all six "parsers not built", /trades server pagination, short-sell + cross-exchange pairing, the floating search; onboarding v3.7.0; the Zerodha F&O grammar 2026-09-01; the eight size-index lists v4.0.0; collapse-to-icons; the demo tour filmed and voiced 2026-08-29, never published), **6 duplicate proposals, 13 stale lines, 3 live product defects** (`lib/analytics/metrics.ts:141-149` returns 0 where invariant 6 wants null on the dashboard's headline KPIs; `metrics.ts:229` a second win-rate denominator; `components/system/command-palette.tsx:155` no Shift guard, so Ctrl+Shift+K opens the panel AND the palette) awaiting the owner's release call (fix wave 2O in 4.3.0, or 4.3.1). **Read the audit's §5 corrected table BEFORE picking any item below**; the lines below are kept as written until that table is folded in.

### 8.00 Open Positions card redesign for `/live` (owner-driven, 2026-09-06; NOT built — SCHEDULED 2026-09-24 as v4.7.0 wave C4 with rulings P1 (NSE 4-level Industry cohort) and P2 (inline sizing calculator); status lives in §0's pickup table, the plan in `VYUHA/LIVE-DESK-RESEARCH/17-POSITIONS-TAB-PLAN.md`)

Owner liked all four round-1 directions and asked for a blend on A's base (editorial ledger): the row gains
quantity, the stop VALUE and its SOURCE chip (manual / ATR 21 × 2 / trail), and a state chip (at entry / at risk /
locked in); the header bars show absolute ₹ beside the percentage; C (position card with the stop–entry–mark–target
zone) becomes a per-position POP-UP; further additions were offered as numbered ideas (row strip, feed state, account
chips, keyboard hints, results/corporate-action chips, a near-stop tint, a Sizing Lab hand-off for no-stop rows; and a
collapsible Risk lens above the table). Canvas: `https://claude.ai/code/artifact/712bcb4e-4c97-4d22-8d1b-02bae8a79b0f`
(page "Blend (round 2)"). Plan, constraints and open questions: `VYUHA/LIVE-DESK-RESEARCH/17-POSITIONS-TAB-PLAN.md`
(moved from the continuation file's §3 on 2026-09-11). Ships in v4.7.0 (wave C4); the free/Pro map, SEBI copy rules and the
`/live` e2e harness apply unchanged. **Placement (owner): charts stay the Live Desk's main view; `/live` gains a
"Charts" (default) / "Positions" (card) tab pair — nothing is replaced.**

Sections 8.1–8.5 were **recovered from the two build-session transcripts** (2026-08-05 → 08-13)
and exist nowhere else in the repo. Claims marked *(verified)* were re-checked against the code
on 2026-08-14; the rest are as recorded in conversation.

### 8.0 Next releases — v3.9.0 "Trust the numbers" and the v4.0 reminder (added 2026-09-04) — ⛔ SUPERSEDED 2026-09-10: v3.9.0 shipped 2026-09-05 and v4.0.0 on 2026-09-06; the bullet list below is kept ONLY as the record of what was deferred and is still unbuilt (see §0 pickup table row "STATE §8 backlog")

Deferred OUT of v3.8.0 by the plan (`docs/V380_BUILD_PLAN.md` §2) and the 2026-09-04 rulings:

- **Broker-truth reconciliation screen** — broker ₹X · Vyuha ₹Y · Δ per FY and per scrip with
  reasons (unpriced sales, product differences, charges the file omits). Needs the **Paytm
  `Realized P&L Detail` parser** (sheet 2 of the `.xls`; 918 rows on the owner's file) and wires in
  the Dhan Realised P&L parser v3.8 shipped.
- ~~**Parsers not built**~~ (SHIPPED v3.9.0 — see §0.1 rows 9 and 15; the live gaps are the 2026-09-17 parser wave): Dhan DP charges (`.xls`), demat holdings, Upstox ledger, Angel One ledger
  and P&L statement; **Dhan MTF Report + Contract Note** (the only Dhan sources with fill times and
  an F&O instrument type — the owner's one futures trade, FUT WIPRO 28 Apr 2026, surfaces there).
- **`/trades` server pagination** — its own change with its own before/after proof: total order
  `(sell_date, created_at, id)`; measure `taxByFy` last-paisa movement, harvest lot status flips and
  holding-clock top-15 membership on the real and perf books; state the `created_at` batch-tie fact.
- **Short-sell and cross-exchange modelling** in `pairSymbolLegs` (covered short vs opening sell).
- **Floating search assistant** (draggable, persists `vyuha-search-panel {v:1,x,y,open}`, stays
  open across navigation); audit log + ledger join the index; Search v1 hardening from the owner's
  own use.
- **v3.8 fix-wave carry-overs:** the UTC-today site at `trades-client.tsx:92` was ALREADY fixed in
  the v3.8 fix wave (`todayIstIso`, now :104 — v3.9 recon 2026-09-04 found this line stale); the 5
  size indices absent from `nse-index-map.json` with no recorded reason (owner question at v4.0).

**v4.0 — Live Desk + sector analytics. ⛔ Retargeted 2026-09-08: v4.0–v4.2 shipped WITHOUT this; the reminder now fires when §3 (Positions tab, 8.00 above) is scheduled — see §0.** Then ask via pop-up
for his TRADE-SENTINAL and Chartink Atlas sector/industry/index files (read those projects only,
never write) for the sector-mapping / deeper-analysis feature, plus the position-sizing calculator
and the tweaks he said he would share. The v3.8 sector taxonomy is the seed (data layer only —
attribution needs cohort prices Vyuha does not store, which would reopen the egress question
PRIVACY.md closes). Also owed: the macOS DMG test when a Mac is available; `VYUHA_KEY_ARCHIVE_DIR`.

### 8.0a v3.9.1 candidates found by the web-platform research (2026-09-05, verified in 07-CROSS-CHECK) — ⛔ SUPERSEDED 2026-09-10: v3.9.1 shipped 2026-09-05; kept for the record

- **Copy:** the brochure/landing "100% LOCAL & OFFLINE" and the hero lede "never sends a single trade
  off your machine" become a half-truth the day a hosted surface exists → "Vyuha Desktop: 100% local
  & offline", lede moved into the desktop column. Do it in the next desktop release regardless.
- **Import hardening (not a desktop exposure today — a single trusted user; a live remote DoS on any
  server):** `app/api/import/route.ts` has no file-size limit and `maxDuration` appears nowhere;
  `lib/import/parse-guard.ts:44-52` calls `XLSX.read` on the full untrusted buffer as its
  *readability* check; `xlsx` resolves to 0.18.5 from npm across 15 `lib/` files (39 total) — the
  copy SheetJS no longer publishes (CVE-2023-30533 fixed only on cdn.sheetjs.com). Decide: SheetJS
  CDN build vs `exceljs`; add size limit, magic-byte check, `maxDuration`.
- **Licence activation** (`app/api/license/route.ts:24`) passes no machine id — binding is enforced
  at read time only. Fine locally; a fact any hosted entitlement design must know.
- Pack: `T:/Thejesh/CLAUDE-CODE/VYUHA-WEB-PLATFORM-RESEARCH/00-INDEX.md`.
- **Not from this research, and already DONE on `main` (`28d6655`) — listed so whoever cuts the
  next release knows it is in the diff:** the overlay entrance-keyframe fix (§2 "Since the
  release"). `app/globals.css` + `e2e/z-search-panel.spec.ts` only; no component classes moved.
  It is the one item here that is a defect in the build users are ALREADY running, so it is the
  argument for cutting v3.9.1 sooner rather than folding it into v4.0.
- **OWNER RULING 2026-09-05 — do NOT cut a release for the keyframe fix alone.** It rides into
  **v3.9.1**, batched with the copy fix above (which this section already marks "do it in the next
  desktop release regardless"). Rationale: the fix is cosmetic and carries no data risk, while the
  release procedure is the full 11-step skill — desktop build, signing, CI 6/6 before the tag,
  release run, deep verify, client ZIP, WDSI, owner publish and off-build-machine install. Two
  must-ship items make a patch release; one 220ms animation offset does not. Nothing to do now; the
  fix is already on `main`.
- **CLOSED 2026-09-05 → shipped in v3.9.1 (pending tag).** All four candidates above are built on
  `main` (uncommitted at the time of writing) — the copy strike-out went further than "Vyuha
  Desktop: 100% local & offline" (the whole positioning is retired; see §2 and DECISIONS
  2026-09-05), import hardening landed as the 32 MB cap + `maxDuration = 60` + magic bytes +
  SheetJS 0.20.3, and licence activation now passes `getMachineId()`.

### 8.1 Blocking the sale — the owner's stated top priority

The owner's chosen priority at the last session's close was **"make it sellable first"**, over
further engineering. The reframing finding: **131 commits and 53 tags in six days produced 2
licence keys, zero of them annual.** The featured SKU had never been sold end to end.
*(Superseded 2026-08-23: BOTH SKUs have now been sold and activated — VY-2026-001 lifetime,
VY-2026-002 annual, see the sale rows below. The finding is kept because it is what set the
priority; it is no longer the state.)*

- ✅ **v2.99.100 was PUBLISHED and was `releases/latest`** (2026-08-21T16:30:25Z, verified via `gh`
  2026-08-24) — ⛔ SUPERSEDED: the published release is whatever §0 says (v4.2.0 on 2026-09-10). The pairing-quadratic fix now reaches every buyer through the updater.
- ✅ **v2.99.98 was PUBLISHED** (2026-08-20 03:23Z; v2.99.95/.96/.97 all published before it). Publishing stays
  the owner's per-release decision. Older drafts still unpublished: v2.99.75/.55/.50/.40/.30.
- ✅ **v2.99.99 was PUBLISHED and held `releases/latest` until v2.99.100** (2026-08-20 15:46:10Z; tag `51b664d` →
  commit `e8198c2`; CI run 32380322684 green on all 5 jobs before the tag; Release workflow
  32380767740 success, 9 assets; `release:verify v2.99.99` → all 3 `.sig` = `4FF85F3BBE1DA21D`).
  **The Angel One pull was then confirmed working against the live broker** (§7). This is the first
  release in this repo's history whose headline fix was verified end to end against the real
  third-party service before the session closed.
- ✅ **The `revocations` prerelease EXISTS** (created 2026-08-12, `prerelease: true`, one
  asset `revocations.json`) — verified 2026-08-15; do not create it again.
- **Owner answers 2026-08-15:** delivery link = mail/WhatsApp, owner sends the package after
  verifying payment; payment = owner shares details, buyer pays via any medium; both to be
  automated later. Two purchases (1 Pro, 1 Lifetime) expected within days.
- **Pricing — RESOLVED 2026-08-14: ₹9,999 is correct.** The repo already ships it
  (`lib/domain/pricing.ts:72`, *verified*), recorded as an "Owner reprice" at v2.99.76. An
  earlier session captured "₹7,999" from conversation; the owner has confirmed that figure is
  superseded. **No code change needed — do not "correct" the price back down.**
- ✅ **Refund/terms sign-off COMPLETE — 2026-08-22.** The ⚠️ OWNER banners are gone from
  `REFUND_POLICY.md` and `TERMS.md` (verified absent from inside the shipped ZIP), and
  `docs/owner/REFUND_TERMS_SIGNOFF.md` now records an answer for every one of its ten steps.
  Two worth carrying forward: **jurisdiction is deliberately "the laws of India" with no city or
  court named**, and the contact channel is WhatsApp + `ktr.thejesh463@gmail.com`, which must stay
  identical on the invoice, the landing page and the feedback form. **A qualified legal read is
  still NOT done** — that is a live exposure, not a pending task.
- ✅ **Annual→Lifetime upgrade — BUILT 2026-08-15** as full credit within the year:
  `scripts/license-upgrade.mjs` + `LICENSE_OPERATIONS.md` §1.5; copy aligned across
  `pricing.ts`, landing page and brochure (pinned by `tests/pricing.test.ts`).
- ✅ **KEY BACKUP TAKEN AND RESTORE-TESTED 2026-08-21.** `vyuha-keys-2026-08-20.vkb` (1.4 KB) at
  `T:\Thejesh\vyuha-key-backups`, holding `license-private.pem` + `license-ledger.jsonl` as of the
  2 existing sales; the owner ran the `--restore` drill and it produced both files. Verified no
  `.vkb` sits inside the repo. **Also copied to an EXTERNAL DRIVE 2026-08-21**, which is what actually
  protects it: `C:`, `T:` and `K:` are all partitions of ONE physical NVMe (Disk 0, SK hynix 1TB —
  measured via `Get-Partition`/`Get-Disk`), so the on-machine copy and `license-private.pem` would
  have been lost in the same disk failure. Any "backup" to another drive LETTER on this box is
  theatre; only off-device copies count. **Re-run after every key issued**, or the backup predates
  that customer.
  Earlier note (owner, 2026-08-15 — testing with friends/colleagues): tooling
  now exists: `license-issue.mjs --save-dir` / `VYUHA_KEY_ARCHIVE_DIR` and
  `license-backup.mjs` — run the backup before the first real sale.

- ✅ **FIRST REAL SALE — 2026-08-23.** Journal (Lifetime), ₹29,999 by UPI, key `A5E2-A025-D6`,
  receipt **VY-2026-001**. Done end to end by the owner at the keyboard: quote in writing (with the
  SmartScreen warning stated upfront) → UTR received → `license-issue.mjs … --lifetime` with
  `VYUHA_LICENSE_NOTE` set (**the first key in the ledger ever to carry a payment note**) → ledger
  + archive verified on disk → `license-backup.mjs` → `.vkb` copied to the external drive →
  receipt + key + ZIP in one WhatsApp message. **ACTIVATED by the buyer the same day** — the
  chain is proven end to end for the first time. Unbound, per §6, and it should stay that way: a
  bound reissue would need `--machine` + `--no-payment` AND a revocation of `A5E2-A025-D6` (a
  new key does not retire the old one), which is the §4 path and is only for a buyer who asks or a
  key caught being shared. Two traps met on the way, now in
  the sale runbook: cmd.exe's `>` redirect cannot create the archive folder (it runs before node),
  so `mkdir` it first; and `₹` is unsafe in a cmd.exe note — use `Rs`. **The 2026-08-02
  `Siddhi@client1.com` key was a TEST, not a sale** — a different person; it carries no payment
  note and still reads as lifetime in the ledger.

- ✅ **SECOND SALE, FIRST ANNUAL — 2026-08-23.** Pro (Annual), ₹9,999 by UPI, key `35CF-B8B5-8E`,
  receipt **VY-2026-002**, buyer Shivangi Kulkarni (`extra.drive1409@gmail.com` — related to the
  lifetime buyer, different household, separate key on purpose). Same flow, `--years 1`.
  **Expires 2027-08-23** — the ledger's first key with a date, status `active`. Backup
  `vyuha-keys-2026-08-23.vkb` verified to hold the 1,500-byte 4-key ledger and copied off-device.
  One trap this run: a same-day second backup is REFUSED (no overwrite), so the morning's bundle
  was renamed `-a` first. **ACTIVATED by the buyer the same day.** The featured SKU has now been
  sold AND activated. **Both SKUs are proven end to end** — two real customers, two receipts, two
  activations, zero support tickets.

**RENEWAL DIARY — nothing in the system reminds you.**
| Key | Buyer | Expires | Chase from |
|---|---|---|---|
| `35CF-B8B5-8E` | Shivangi Kulkarni | **2027-08-23** | 2027-07-23 (the app shows the buyer a 30-day countdown from then; you see nothing) |

**2026-08-30 — a BUYER ONBOARDING was completed (owner reported).** Recorded here as a sales fact.
**It does NOT discharge §8.4's first-run onboarding item**, which is the in-app flow and is still
genuinely unbuilt — verified this session: the only two greps for `onboard|first-run|welcome-wizard`
in `app/`, `components/` and `lib/` are unrelated comments (an empty-dashboard branch in
`dashboard-client.tsx:433`, and trial-day arithmetic in `license.ts:162`). The two facts are
deliberately kept apart so nobody later reads "onboarding completed" as "the feature shipped".

**Recommended next move (as written 2026-08-30):** the sale flow is proven on both SKUs. First-run onboarding (§8.4) is now
the highest-leverage build — it is the only item that changes whether a STRANGER buys.
⛔ SUPERSEDED 2026-10-05 — the paragraph above was true on 2026-08-30 and is NOT current: a first-run wizard
shipped in v3.7.0 (`9ba3671`, 2026-09-03) and a getting-started strip in v4.6.0 W4 (`6a4b966`, 2026-09-25).
The remaining work is "connect and extend", scoped for the release after v4.8.0 (§0.1 row 22).

### 8.2 Release-day actions — BOTH now run (updated 2026-08-24)

- ✅ winget: PR [#421585](https://github.com/microsoft/winget-pkgs/pull/421585) submitted
  2026-08-20, all validation passed, awaiting a community moderator (details in the §2 winget row).
- ✅ Microsoft false-positive submission: WDSI, 2026-08-22, all three v2.99.100 binaries
  (case IDs in the §2 Defender row).

The standing fact that made these matter: **SmartScreen reputation accrues per FILE HASH**, so a
53-tag cadence guarantees every buyer meets a cold warning until winget carries the install.
winget is the intended fix. Step-by-step: `docs/owner/WINGET_AND_SMARTSCREEN.md` (2026-08-15).

- **macOS notarisation not purchased** (Apple Developer Program 99 USD/yr — DECISIONS 2026-12-09 SE-08). Mac users still hit
  "developer cannot be verified"; `notarytool` wiring waits on it.

### 8.3 Documentation staleness — worst offender FIXED 2026-08-15

✅ **`docs/client/GETTING_STARTED_DECK.html` was fixed on 2026-08-15** (in the uncommitted
launch-pricing changeset): version chips now v2.99.94, all 6 brokers named, import slide lists
the 6 parsers + column mapper + 3 API pulls (PDF no longer sold as an import path), Pro list
carries Lenses/Expiry/RoM/Scaling/selected-trades PDF, and macOS install + SmartScreen notes
added. The pre-existing stray `</div>` was REMOVED on 2026-08-15 (v2.99.95), verified by a
div tag-balance check (no negatives, final depth 0). The remaining staleness items from the
17-item list (recorded 2026-08-13) were never written down and are unrecoverable; on 2026-08-15
TERMS/PRIVACY apply-to lines, deck chips, client README, INSTALLATION_GUIDE were brought to
v2.99.96 and `docs/owner/DOC_AUDIT.md` now holds the per-release checklist, guarded by
`tests/client-docs-version.test.ts` and `tests/no-indicators-in-client-docs.test.ts`.

### 8.4 Engineering backlog

- ✅ **Load testing is 14 of 14** (C8 added 2026-08-21). Five defects fixed (B1, B2, B5, B6, C2-adjacent),
  B7 half-fixed (15→8 decodes; ≤2 needs parsers to share a parsed workbook — `it.fails` pin),
  C7 no defect. Numbers in `tests/load/README.md` and DECISIONS.md 2026-08-15.
- **PDF parser is dead but registered** — see §7 *(verified)*.
- ✅ **Broker files (Paytm, Zerodha, Upstox) — DELIVERED and verified 2026-08-20 (v2.99.98).**
  API client details were NOT supplied; the Kite pull is unchanged and an Upstox API pull was
  offered and deferred (would add a 4th `lib/import/api/*` client + the "3 API pulls" claim
  cascade). Upstox file parsing was schema-verified only — ⛔ DISCHARGED 2026-09-04: `tests/golden-books.test.ts`
  pins a populated export to the paisa (AGENTS.md, "Never invent a parser"). **Intraday data integration is NOT required** (owner, 2026-08-15).
- **Zerodha F&O symbol grammar** — blocked on 3–5 real tradingsymbol rows the owner said he
  would supply; never delivered. The private tradebook on disk appears equity-only.
- **Intraday bar import** — named repeatedly as *the* analytical ceiling: MAE/MFE, trade replay
  and session edge are all EOD-bound. ⛔ The "data-source decision" was never open: the owner
  ruled intraday NOT required on 2026-08-15 (two bullets up). Struck 2026-09-10; re-raise only if
  the owner reopens it.
- **First-run onboarding flow** — was the explicit #1 next-cycle pick, since trial→paid is the
  bottleneck and nothing guides a fresh install through import → mark → first review. ⛔ "Never built"
  was STALE (corrected 2026-10-05): a first-run wizard shipped in v3.7.0 and a getting-started strip in
  v4.6.0 W4; what is missing is the journey AFTER the first import. Scoped for the release after v4.8.0
  as "connect and extend" — §0.1 row 22 and §0.4 item 27.
- **`v2.99.0` tag — checked 2026-08-14, KEEP it.** It points at `54c6a7c`, a real release commit
  on `main`, and matches a real CHANGELOG entry ("Vyuha runs on a Mac, and the seller journal
  grows up"). Only its GitHub *draft release* was deleted; the tag itself is legitimate history.
  An earlier session asked whether to delete it — the answer is no. `v2.97.0` was
  **deliberately never released**, so tags jump v2.96.0 → v2.98.0 *(verified)*.
- One commit on `main` **bypassed branch protection** (2 of 2 required checks skipped).
- ✅ **"Dead preview pane" — CLOSED 2026-08-15.** It was the dev-tool browser pane on a `/trades`
  dev build, unhydrated seconds after load; root cause and guard are DECISIONS.md 2026-08-10
  ("networkidle is not hydration") + `e2e/helpers.ts gotoHydrated`. No app defect.
- Option-seller depth round 3 — scoped, never started.
- B1 share-card funnel — planned as a "highest-leverage build", never built. B2 referral codes are BUILT (v4.6.0 W6:
  `scripts/license-issue.mjs --ref`, `license-list.mjs --by-ref`; corrected 2026-12-10, audit DB-F13).
- ✅ Screenshots retaken 2026-08-15 by `scripts/retake-screenshots.mjs` (23 shots): `skin-royal.png` is
  deleted; the set is dashboard, trades, lenses, pricing, staged-position, arjuns-eye, rom-report,
  kpi-drilldown, playbooks, calculator, risk, options-journal, edge-report, tax-pack, surveillance,
  settings-appearance, custom-theme and skin-{lime,rose,ember,sapphire,aurora}; README renders the
  new set (guarded by `tests/readme-claims.test.ts`).
- Intraday data: NOT required (owner 2026-08-15) — drop from the ceiling list until reopened.

### 8.5 Open questions the owner never answered

Whether to collapse "theme" and "accent skin" into one list (9 skins × light/dark × tint ×
panel style keeps multiplying axes).

*(Closed 2026-08-22: the refund/terms sign-off is COMPLETE — every step in
`REFUND_TERMS_SIGNOFF.md` is answered, the banners are gone, and jurisdiction stays "the laws of
India" with no city named, by the owner's decision. The one thing still outstanding is a
qualified legal read, which is an exposure rather than an open question.)*

*(Closed 2026-08-20: ship v2.99.99 now for the Angel One fix, or wait on a live OpenAlgo pull? —
**shipped now**, with OpenAlgo switched off and absent from every buyer-facing document.)*

*(Left this list 2026-08-14: Pro annual pricing — ₹9,999 [REPRICED to ₹7,999 on 2026-08-31; §0.4 item 7 and `lib/domain/pricing.ts` are the truth — backlog audit 2026-09-16]; the `v2.99.0` tag — keep; the PDF
parser — by design. Left 2026-08-15: delivery link — mail/WhatsApp manual; v2.99.95 published;
revocations prerelease exists; annual→lifetime — full credit within the year; intraday — not needed.)*

### 8.6 Growth posture — EVOLVE every day (owner directives 2026-09-01, 2026-09-05)

**The former blanket non-goals list ("no more brokers, no more report screens, no cloud AI,
no backtesting, no new subsystems") is RESCINDED by the owner on 2026-09-01: the product must
evolve continuously.** New brokers, new screens, new capabilities and new subsystems MAY be
proposed and built. What replaces the ban is a gate, not a wall — every expansion still goes
through: (a) propose what fits the app's structure and what it costs, owner approves BEFORE
building; (b) the 10 invariants in `AGENTS.md`; (c) a test that reddens on the reverted code;
(d) `npm run verify` stage gates and the adversarial diff-audit before any release.

Correctness rules that were bundled into the old list SURVIVE on their own merit (they were
never growth bans): never invent a parser for a format nobody has published — Kotak Neo and
Sahi stay on the generic column mapper until a VERIFIED real export pins the layout; taglines
avoid outcome claims (SEBI-adjacent); no paid code signing (a cost decision — free workarounds
only, revisit separately if the owner chooses). Positioning is now **"Desktop or Web: the trader
chooses"** (owner directive 2026-09-05): Vyuha is one platform for a trader, from trading to
journaling. Vyuha Desktop keeps its technical guarantees — a serverless Ed25519 licence check, a
7-day trial with no signup, a download-only launch check, and the journal in one SQLite file on
the user's PC — and those stay stated as facts, never as a brand promise. The web platform is the
more advanced surface. Cloud-touching features ON THE DESKTOP (BYO-key LLMs, cloud data sources)
still need an explicit owner decision per feature, opt-in, and honest disclosure copy — not a
silent default.
Reversal recorded in DECISIONS.md 2026-09-01. Positioning superseded 2026-09-05.

### 8.7 Standing instructions from the owner

- *"Update the client package with all the latest features, upgrades and fixes properly
  (remember this every task has to be done)."* — treat as part of every release.
- *"SPECIAL CARE TO MONETIZATION PART"* — repeated across many turns.
- *"Tell me what fits this app's structure and what it costs, then build the one we agree on.
  Don't guess and implement."*
- **Fixtures are schema-only.** Real exports live gitignored in `tests/fixtures/private/`; never
  commit or quote identifiers. **Label every claim VERIFIED (against a real file) or INFERRED.**
- Scope searches to `app/`, `components/`, `lib/`, `e2e/`, `tests/`. No adjacent refactors.
- ✅ Paytm Money reconciliation DONE 2026-08-20 (§7). Upstox file values — ⛔ DISCHARGED 2026-09-04
  (`tests/golden-books.test.ts`, populated export met to the paisa).
- Public launch was planned as **3.0.0** (gated on first-run onboarding, owner 2026-08-23) — ⛔ SUPERSEDED:
  3.0.0 shipped 2026-08-29 and the product has been sold since; a first-run wizard (v3.7.0) and a getting-started strip (v4.6.0 W4) ship — what is missing is the journey after the first import (§8.4, §0.1 row 22; corrected 2026-10-05).

---

**Growth engine** — `docs/owner/GROWTH_ENGINE_PLAN.md`, not started:
- Engine 1: content engine for X/Twitter, compliance-first, own account, automated.
- Engine 2: audience-research engine, **list-building only, no auto-outreach**.
- Guardrails and build order are specified in that file; the "Non-negotiable" section is
  binding.

**Monetization** — `docs/owner/MONETIZATION_PLAN.md`:
- Suggested 2–4 week launch sequence is written and not yet executed.
- Pine Script invite-only indicators launch kit exists (`docs/owner/INDICATORS_LAUNCH_KIT.md`,
  `PINE_SCRIPT_INVITE_ONLY.md`).

**SEBI posture** — read `PINE_SCRIPT_INVITE_ONLY.md` §Disclaimers alongside
`MONETIZATION_PLAN.md` §5 before any marketing copy ships. v2.99.94 already retired four
claims that were not true; hold that line.

---

## 9. How to work in this repo

1. **Read `AGENTS.md` first.** Its 10 invariants encode bugs that were expensive to find.
   Breaking one reintroduces the bug.
2. **Check `docs/DECISIONS.md` before re-measuring anything** or changing a constant that
   looks arbitrary. It records why the obvious alternative loses.
3. **Append to `DECISIONS.md`** whenever you measure something or deviate from a default.
   Use the global `decision-log` skill (`C:\Users\theje\.claude\skills\decision-log\`).
4. **`npm run verify` before claiming done** — not `npm test`. Use the global `prove-it`
   skill (`C:\Users\theje\.claude\skills\prove-it\`), or `/vyuha-verify`.
5. **One task per session; `/clear` at boundaries.** Update this file before you clear.
   Measured on the sibling project: cost per call scales ~7.5× from <100k to ~1M context, and
   cache reads were 76% of spend. See `C:\Users\theje\.claude\skills\token-efficient-coding\`.
6. **Money is integer paise in the DB, rupees at runtime.** Converting twice is a 100× bug
   that unit tests did not catch — only a check against real data did.
7. **Delegate to this repo's agents** — `.claude/agents/`: `vyuha-monitor`, `vyuha-auditor`,
   `vyuha-builder`, `vyuha-design-reviewer`, `vyuha-seam-tester` (the verifier and the release
   steward agents were deleted in `7043da6`, 2026-10-16); commands `/vyuha-verify`,
   `/vyuha-status`, `/vyuha-audit <target>`. `.claude/hooks/` guards probes and the lockfile.

---

*Maintained by hand. When it disagrees with `AGENTS.md`, `AGENTS.md` wins.*
