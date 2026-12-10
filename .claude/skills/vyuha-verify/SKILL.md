---
name: vyuha-verify
description: Run the VYUHA gate (npm run verify) in a forked context and report the exit code and both vitest counts against the PASS line of VYUHA-STATE.md §0.3 V2. Use when about to say the suite passes, before a tag, or after a wave of edits lands.
user-invocable: true
context: fork
background: false
arguments:
  - name: extras
    description: "Optional: e2e and/or load to also run those suites (e2e needs port 3100 free)."
    required: false
---

# /vyuha-verify

Runs `npm run verify` ONCE in a forked context, so the 5-8 minute log never enters this
session. The gate is `typecheck && lint && test && build` — `npm test` alone is not the
gate, because client components import `lib/license.ts` and a `node:child_process` in that
import graph fails only at `next build`.

Task for the agent:

1. Run the gate once from `"T:/Thejesh/CLAUDE-CODE/VYUHA/TRADE-JOURNAL"`, capturing to
   `verify.log`, and echo the exit code yourself — the harness's "[exited with code 0]" is
   the wrapper, not the command.
2. Report `Test Files N passed` and `Tests N passed`, and compare both to the PASS line of
   `VYUHA-STATE.md` §0.3 "V2 — the gate" (grep `V2 — the gate`; read that one line, never
   the whole file), quoting its line number. A DROP is a deleted test, not a smaller
   suite — name the deleted files. Failures that are ONLY `Test timed out` in files the
   change does not touch are that line's FAIL-J case: report them as such, with the count.
3. Report `git diff --numstat package-lock.json` (deletions must be 0) and `npm ls esbuild`.
4. Report the count of `tests/zzprobe-*` files. Non-zero blocks a commit.
5. If `$extras` contains `e2e`: check port 3100 is free with netstat FIRST, then run it.
   If it contains `load`: run `npm run test:load`.

Return the agent's table verbatim. Never summarise an exit code into a word.
