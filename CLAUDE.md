@AGENTS.md

**Read `VYUHA-STATE.md` §0 (repo root) before starting work, then its §3 for where any other
answer lives — never the whole file** (it is over 240 KB; every earlier section is history).
§0 is the handoff contract — verified current state, what shipped, what is blocked, the open
decisions; §3 is the routing table telling you which file answers which question. The file is
referenced rather than imported so it costs nothing until you read it.

On conflict: the owner's recorded rulings (`docs/DECISIONS.md`) outrank everything — where the
code disagrees with a ruling, the code is the defect: report it, don't follow it. Below the
rulings, `AGENTS.md` wins over `VYUHA-STATE.md`, and the code wins over both.

Before `/clear`, update `VYUHA-STATE.md` with verified numbers — not recalled ones, then
`npm run drift:close-out` must print 0 FAIL (fix the doc, never the check).
