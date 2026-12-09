# Veto screen — pass/fail per candidate (never averaged)

| # | Question | Fails when | Usual result |
|---|---|---|---|
| V1 | Shows a number the app cannot derive? (inv. 6) | an invented/defaulted capital base, counterfactual P&L, benchmark, "typical trader" figure | RESHAPE to "—" or a gap figure, else KILL |
| V2 | Gates the user's own record? (inv. 7) | a trade, note, export or backup behind Pro | RESHAPE: gate analytics, never the record |
| V3 | A rate outside `charge_config`? (inv. 3) | a statutory rate/slab/threshold literal in logic | RESHAPE |
| V4 | Money converted twice, or a price level rounded? (inv. 1) | app code converts; a per-unit price is rounded | RESHAPE |
| V5 | Unscoped read, or a write to account 0? (inv. 8, 9) | skips `getSelectedAccountId()`; writes "All accounts" | RESHAPE |
| V6 | DB/React in a pure module? (inv. 2) | `lib/{engine,analytics,risk,domain}` imports either | RESHAPE: maths first |
| V7 | Changes staged pricing, the parent aggregate or restore safety? (inv. 4, 5, 10) | a rule altered, not read | OWNER-DECISION |
| V8 | A parser with no verified real export? | layout from a guess/screenshot/forum | KILL the parser; the mapper asks |
| V9 | A new network host, or user data sent anywhere? | any new call or upload | OWNER-DECISION, per feature, opt-in, disclosure drafted (D4) |
| V10 | A dependency? | AGPL/GPL always; others need the lock splice (AGENTS "Adding a dependency") | KILL (AGPL/GPL); else note cost |
| V11 | Copy implies an outcome or advice? | "improve returns", "signals", "should buy" | RESHAPE copy; KILL if the feature IS advice |
| V12 | Contradicts a recorded ruling? | a DECISIONS / 06-ANSWERS row | OWNER-DECISION citing the row |
| V13 | Rests on an unchecked claim? | "no competitor has", "users want", "a day" without a row | back to step 1 |
| V14 | Needs money / a paid service / paid signing? | any spend | OWNER-DECISION |
| V15 | Overlapping lenses as a partition, or a snapshot without its as-of? | theme P&L summed exclusively; undated bundled data | RESHAPE |
| V16 | Revives a KILLED item? (D3) | the killing row has not changed | KILL stays; cite the row |
