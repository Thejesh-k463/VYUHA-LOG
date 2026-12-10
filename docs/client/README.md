# Welcome to Vyuha

**Every warrior had a charioteer. Yours keeps count.**

A trade journal for Indian retail traders — desktop or web, the trader chooses. You are running Vyuha Desktop. There is no
account and no telemetry in the desktop app — nothing about your trades leaves your
computer unless you switch on a feature that sends it, and each one says so
before you can.

## Built by one person, shaped by the people who use it

There are plenty of trade journals now, and AI has made it easy for anyone to
build another. Vyuha is different in what it does — and in where it runs.

- **It runs on your own computer — Windows or Mac.** Unprompted, the desktop app
  touches the internet exactly once: a check for updates at launch. Anything
  else — the end-of-day price download, broker pulls, the Telegram digest — is
  off until you switch it on.
- **It takes behaviour as seriously as P&L.** When you exit, how long you hold,
  whether you moved a stop after entry — the parts of a trade a profit column
  cannot hold.
- **It goes deep on Indian tax.** Head-wise segregation, set-off and
  carry-forward, the return's own schedule codes — cited under the Act that
  governed each year.
- **And it has begun on option strategy.** Payoff at expiry, Greeks across the
  book, premium capture, roll chains.

That last one is a start, not a finished article — and saying so is the point.

**The promise.** As the user base grows, the app grows with it, and what you ask
for shapes the roadmap and the architecture rather than a backlog nobody reads.
If a request is feasible, it gets built. And where a group of traders — or a
single trader — needs something specific, a tuned build is on the table.

You don't get that from software with a support queue.

## Prices (as of 10 November 2026)

Your journal is free forever. Pro — Monthly is **₹999 for the first month**, then ₹1,499 a month.
Pro — Annual is **₹9,999/yr** and Journal — Lifetime is **₹29,999** once. The struck-out figures in
the app (₹14,999/yr and ₹75,000) are the prices these are planned to become. Settings → License shows
the current prices and the date they were set; the prices in the release notes below are what each
release sold at.

## New in v4.9.0

The release that follows SEBI's new closing-auction hours, corrects several tax figures, starts your trial at your first trade, lets you write a plan before you trade, and shows how sure each headline number is.

| Upgrade | What it gives you |
|---|---|
| **SEBI's closing-auction review (effective 7 December 2026)** | From 7 December 2026 every stock trades continuously to 15:30, the closing auction runs 15:30–15:40 with matching to 15:45, and equity derivatives trade to 15:45. The bundled market calendar carries the new hours as dated rows, so a day before 7 December keeps the old ones. The close-of-session mark for **F&O stocks is written from 15:46 IST** (15:31 for other stocks, unchanged), and the Live Desk **reconnects its stream once at 15:46 IST** while it is open. The live window now ends at **about 15:50 IST**. A Telegram end-of-day digest still set to the old default of 15:45 moves to 15:50, after the F&O mark. |
| **Tax figures corrected** | These change figures you may already have given your CA. Long-term gains on gold, silver and international funds (s.112) no longer use the ₹1.25 lakh equity exemption, and such a unit's long-term gain under s.197 is now taxed at 12.5 % (it was blank). A same-year F&O loss now meets intraday profit first. Where the law leaves a set-off choice to you, the tax total shows — with each alternative listed rather than one chosen silently; this now includes FY 2024-25, when gains on both sides of 23 July 2024 (the rate change) are reduced by a loss or the exemption. Tax figures for a partly-sold staged position now use the cost and date of the lots actually sold (first in, first out); P&L still uses the average. Shares bought before 1 February 2018 now get the 31 January 2018 value on the year's summary too, as they always did in the set-off. IPO STT is added back. The dividend TDS threshold is ₹5,000 up to FY 2024-25 and ₹10,000 from FY 2025-26, counted across all your accounts as one taxpayer. The tax-loss harvest page no longer shows a loss for a lot it has no price for — it shows "—". |
| **Your trial starts at your first trade** | The 7-day Pro trial now starts the first time you import or enter a trade, not when you install. Until then everything is unlocked. A v4.8.0 journal keeps the trial date it already has. |
| **First read and Getting started** | After your first import the dashboard shows a First read of the year — the same figures as the tax report — once. Then a "Getting started · N of 6" pill lists the next steps, such as recording a planned stop and reviewing a trade. The welcome steps now appear only on the very first launch. |
| **The app starts more reliably** | The window opens only once the app inside answers; if it cannot start, a page tells you why, where the log is, and offers Retry. Opening Vyuha a second time brings the open window forward. |
| **Trade Ticket (free)** | Write your plan in the calculator before you trade — entry, stop, target, size — and the app matches it to the fill. It says "planned before the fill" only when the ticket was saved before your first entry; a same-day trade without times says "timing unproven". Once the trade closes you can grade the plan (right, partly, wrong) and keep a note on it, with or without a grade. |
| **No streak counters** | The dashboard's "Current streak" card, the calendar's green/red-day runs and the best/worst streak figures on Lenses and Arjun's Eye are gone. Your best and worst days stay. |
| **F&O closing prices and ban history (off unless you turn it on)** | When you switch it on in Settings and accept what it reads, the app downloads one NSE F&O price file each evening for the underlyings you have traded, keeps the latest 60 sessions, and keeps a dated history of the F&O ban list. A day it could not read shows "unknown", never "no ban". |
| **How sure is this number? (Pro)** | Win rate and expectancy on the dashboard and in Lenses show a 95 % range that counts trading days, not trades (none below 10 days). The Sharpe card says how likely the edge is real and how long a record it needs. The Review Desk lists the most informative trades first and says why. |
| **Heat, three ways (Pro)** | The Live Desk and /risk show heat at your stops, if prices gap, and for positions with no stop. An unstopped part of a staged position is left out rather than counted at its full value, so the figure reads "at least". |
| **Today's rulebook (free)** | Your own rules for the day on Sessions and the Live Desk, without streaks. Daily limits now count a short correctly. |
| **Behaviour checks, stricter** | They read the side and the opening of each trade. A trade without entry and exit times is left out and counted, never guessed. The Edge Clinic needs at least 10 separate trading days before it calls a finding established. |
| **Automatic verified snapshots** | Vyuha keeps 7 daily, 12 monthly and 3 before-restore copies of your journal, each checked; Take now and Restore are on the Backup page. In the uninstaller, ticking "Delete the application data" still erases the data folder only after the copy to `Documents\Vyuha-backup-<date>`, and that copy now includes the `snapshots` folder too. |
| **The charges claim, measured** | On a real Dhan report the exchange charge and SEBI fee match the broker's to ₹0.02. STT and stamp duty come out higher than Dhan's (21.9 % and 15.4 %), because the two classify some same-day trades differently — so your costs are overstated, never understated. |
| **Design** | Reduce motion; a drawdown band; Ctrl+Shift+K opens search; a trial banner. |
| **Fresh reference data** | NSE index lists as of 9 December 2026, the ISIN list and industry classification refreshed the same day, and NSE's ETF list (368 ETFs). |
| **A request not addressed to the app on your machine is refused** | Every page and every request is now checked for the address it was sent to: only this machine's own names (`localhost`, `127.0.0.1`, `[::1]`) are answered, so a web page you visit that points its own name at your machine (DNS rebinding) cannot read your journal or save anything in it. |
| **Exports are safe to open in a spreadsheet** | A CSV text cell that starts with `=`, `+`, `-` or `@`, for example a name that came in from an imported file, is written with a leading `'`, so Excel or Sheets shows it as text and does not run it as a formula. A plain signed number such as `-443.14` stays a number, and the XLSX export is unchanged. |
| **Attachments open safely** | A screenshot you attached (PNG, JPEG, WebP or GIF) still opens in the app. A file of any other type, for example one brought in by a restored backup, is downloaded and not opened, so it cannot run anything inside the app. |
| **The uninstaller copies `vault.key` too** | Ticking "Delete the application data" still erases the data folder, only after your journal and licence key have been copied to `Documents\Vyuha-backup-<date>`, and that copy now includes `vault.key`, the file that unlocks the licence key stored in your journal. To restore after a reinstall on the same PC and Windows user, copy **both** `vyuha.sqlite` and `vault.key` back into the data folder. |
| **Recording an open trade by hand needs Pro** | The app already locked the "Open trade" button for free users. Saving an open position now checks the licence too. Recording a closed trade, editing, closing, legs and imports stay free. |
| **Fonts ship with the app** | The app's three typefaces (Inter, JetBrains Mono, Space Grotesk; SIL Open Font Licence, listed in `THIRD-PARTY-NOTICES.txt`) are bundled, so no font is fetched from the internet at build time. |
| **Upgrades in place** | A v4.8.0 journal opens straight into v4.9.0. **Seven database upgrades (0082–0088)** are applied on first launch: 0082 moves a Telegram digest send time still at the old default of 15:45 to 15:50; 0083 remembers that you have seen the dashboard's First read; 0084 adds trade tickets (a plan written down before the fill); 0085 adds the F&O contract closing prices read from NSE's bhavcopy; 0086 adds the dated F&O ban-list history; 0087 adds an empty table for a future CA packet feature (not in this version); 0088 adds the market-breadth history the Atlas keeps per session. Each adds a table or a setting, or changes one setting; no money figure already stored on a trade moves. Before it runs, the app writes a full copy of your database to `backups\pre-migrate-<timestamp>.sqlite` in your data folder; **take your own backup first, as always**. |

**Windows and macOS, one licence.** Vyuha Desktop is sold for **Windows 10/11 (64-bit)** and for **macOS 11 (Big Sur) or later**,
under the same licence at the same price.

**Not in this release, said plainly.** **There is no build for Macs with an Intel processor in v4.9.0**: an Intel Mac keeps
v4.8.0, which keeps working with your journal and licence, and is not offered this update; an Intel build follows in a
later release. Windows and Apple-silicon Macs get v4.9.0. The Windows installer is still **not code-signed**, and the Mac app is still **not signed
or notarised by Apple**; the first-launch steps in the v4.8.0 notes below still apply. The market calendar still ends on
**31 December 2026**: NSE has not published the 2027 holiday list, so Telegram alerts still stop after that date until it is bundled. A broker file whose sale
closes lots bought on both sides of the 12-month line still records one tax head for that sale, dated from its oldest
lot. Muhurat 2026's hours are stated in the calendar but not treated as a session.

## New in v4.8.0

The release where a second pull on the same day stops instead of counting a sale twice, one contract written two ways by one broker's two sources closes as one, the Clinic says when a setup has faded — in rupees — and Vyuha is sold for Windows and macOS.

| Upgrade | What it gives you |
|---|---|
| **Fixed: a second pull on the same day stops instead of adding a sale twice** | In v4.7.0, when the day's first pull closed a sale against an older open position, a later pull the same day stating a larger sale was **added beside it** — 225 sold where the broker stated 150, in the reviewer's test. Now the later pull **stops at the duplicate dialog** and names what closed the position — today's earlier pull, an earlier pull today (a v4.7.0 close, which stored no file name), or a Data Quality join you made today — and the steps that record the new total: in Trades, **Un-close** the position (or undo the Data Quality join), **delete the sale row** that brings back, then **pull again**, and the pull closes the position itself. **Nothing is committed until you choose**; committing anyway records the pull's figure beside the sale already counted, so the day is counted twice — the dialog says so. The OpenAlgo pull now counts as one of the pulls that restate each other within a day (with Dhan, Angel One, Upstox, Fyers, Kotak Neo and Nuvama), and a pull that replaces today's earlier row does what its preview said. |
| **Fixed: "already recorded" instead of a database error** | A close that would store a sale your journal already holds is refused in the preview and in the commit, where it used to fail with `UNIQUE constraint failed`. Nothing is closed automatically; the duplicate dialog marks the row "already recorded" and names the earlier record and the step that resolves it — Un-close that record, delete that earlier row, or undo that Data Quality join — or commit anyway to record the row beside it. |
| **A Data Quality join can be undone** | A position you closed from Data Quality carries **Undo Data Quality join** in its row menu on Trades: the position reads open again, and the row the join removed comes back from Deleted items. Deleted items are kept beside the journal, not inside a backup, so a join cannot be undone on a machine restored from one. |
| **One contract, two names — closed as one** | When two of your sources for one broker write a contract two ways — a weekly option by the exchange's compact name (`NIFTY2692225000CE`) and by its date (`OPT NIFTY 22 Sep 2026 25000 CE`), or a share with and without its series suffix (`SBIN-EQ`, `SBIN`) — the two now match **exactly** and the sale closes the position, for every broker. Two ISINs of different issuers never match. |
| **A month-level pair asks you first** | A compact **monthly** option or a **future** against a dated name cannot be proved one contract from the names alone, so it is **never closed on its own**: both rows stay, the import tells you, and **Data Quality lists the pair with both names and a tick** — "These two names are one contract" — before it joins them. **On your first launch after the update, Data Quality's count can rise:** positions already split under two names in your book are listed there, to join one at a time; the update rewrites nothing. |
| **The Clinic's decay card** | In each setup's Detail on the Clinic tab, a cell with at least **60** trades carrying an R shows two figures first — **USUAL · first N trades** (the average R of the first half) → **RECENT · since trade M** (the average since the trade where a possible drop was flagged; "last N trades" when nothing was) — then a chip ("−0.18R a trade", or "no drop detected") and a rupee restatement, for example **"For every ₹1,000 risked: ₹548 → ₹370"**, over a small line of the 30-trade rolling average. The rupee line appears only where every R in the cell is a multiple of a real risk (a stop or a typed risk): one R from the default per-trade cap hides it, and a trade with no R is not in the card's sample. A cell measured in units of your per-trade cap says so instead. |
| **A currency derivative typed by hand is refused** | "Currency derivatives are not priced by Vyuha (no charge profile covers them), so a currency trade cannot be added by hand. Nothing is saved." The form disables Save; the charges preview and the save refuse. A currency row already in your journal stays **editable, closable and deletable**. |
| **Currency and NCDEX rows in files: refused and named, the rest imports** | An NCDEX row in the **column mapper** used to fail the whole file; now it is refused and named — "N NCDEX rows were refused: NCDEX contracts are not imported from this file (no charge profile covers them), so nothing was imported for: …" — and Nuvama's P&L report says the same of its NCDEX lines. Every broker parser (Zerodha, Angel One / Upstox, Fyers tradebook and realised P&L, Dhan's Global Transaction Report, Nuvama, Paytm Money) now refuses a currency contract **by its name inside its own rows**, so a refused row never becomes a trade and the Fyers realised-P&L import stores no reference figure for it (a file's own stated totals still include it). A Zerodha Console file whose own totals include refused rows now says so: "… that gap is expected, not a missing trade." An Angel One Tax P&L derivative row with a Segment other than `NSEFO` or `BSEFO` imports as the file names it, with a warning to check it. |
| **Three heavy screens carry less of your book** | The Live Desk's **Positions** tab shows the **largest 150** positions by money deployed ("Showing 150 of N positions, largest deployed first.") with a **Show 150 more** button, while the header totals, the risk lens and the cohorts still read the whole book; `j` past the last shown row brings the next one in. **/strategies** draws its payoff points in your browser from the same arithmetic, so no figure changes. **Arjun's Eye** reads the Clinic card from a small stored summary instead of re-reading your book and parsing the whole report. |
| **Fixed: no blank area under the sidebar** | Scrolling past the end of a page (the dashboard and Settings showed it) could move the whole window up and leave an empty area below the sidebar. The app's frame now stays the size of the window on every page. |
| **Market data as of 5 October 2026** | ISIN → symbol map: **5,912** listed ISINs (was 5,745), **7** superseded ISINs linked to their successor. Stock universe: **5,617 of 5,649** equities classified (99.4%) with the exchanges' own industry, AMFI's 30 June 2026 bands (large 100 / mid 147 / small 4,654), and the first **11** recorded reclassifications. NSE index map: **62** indices over **1,404** symbols, now carrying **5 former tickers** (AMARAJABAT, HEG, MINDAIND, TATAMOTORS, TATAMTRDVR) forward so an option leg still held under an old name keeps its ISIN. ETF list: **351** ETFs (261 equity-oriented / 90 other), as NSE last published it on 17 September 2026. `/instruments` shows the as-of date and sha256 of the stock universe, the index map and the ETF list. The market calendar is unchanged and ends on **31 December 2026**. |
| **Upgrades in place** | A v4.7.0 journal opens straight into v4.8.0. **One database upgrade (0081)** is applied on first launch: one empty column on the Clinic's cache — derived data, outside your backup, filled by the next compute. No money figure already stored on a trade moves. Before it runs, the app writes a full copy of your database to `backups\pre-migrate-<timestamp>.sqlite` in your data folder; **take your own backup first, as always**. **The Clinic recomputes once per account** after the update (engine c4.0) — "Computing the Clinic…" shows while it does. On Windows the installer runs the v4.7.0 uninstaller once first, and that one is the guarded uninstaller: ticking "Delete the application data" still erases the data folder, but only after your journal and licence key have been named and copied to `Documents\Vyuha-backup-<date>`, and Cancel leaves everything as it is. **Nothing to re-accept; no new dependency.** |

**Windows and macOS, one licence (from 19 November 2026).** Vyuha Desktop is sold for **Windows 10/11 (64-bit)** and for
**macOS 11 (Big Sur) or later** — a Mac with Apple silicon or an Intel Mac — under the **same licence at the same price**. Each machine type
has its own client package (`…_Windows-x64_…`, `…_macOS-Apple-Silicon_…`, `…_macOS-Intel_…`); START_HERE.md in each says which is
yours.

**Not in this release, said plainly.** The Windows installer is **not code-signed**, so
Windows SmartScreen warns once ("More info → Run anyway"); that is expected. The Mac app is **not signed or notarised by Apple**, so
the first time you open it macOS says it cannot verify the developer — open System Settings → Privacy & Security and click
"Open Anyway" (on macOS 14 and earlier, Control-click the app → Open also works). The **Fyers, Kotak Neo and Nuvama pulls are still
not verified** against a real account (today's trades only), and **Kotak Neo and Sahi files** still go to the column mapper. A
**month-level pair is never closed without your tick**, and positions already split in your book are listed, not rewritten. **A Data
Quality join cannot be undone after a restore from a backup** (Deleted items are not in it). A currency contract is recognised by a
stated currency segment or venue, or by a name Vyuha reads as one of the seven pairs: a contract whose name is outside both, listed
under a non-currency heading of a Dhan P&L file, still imports (the file's own Currency block is skipped by its heading). Currency
rows imported before v4.7.0 are not re-priced. Telegram alerts still stop after **31 December 2026** until the 2027 NSE holiday list
is bundled. On the Positions tab, `k` with nothing focused lands on the last shown row. The decay card's small chart is pinned by
tests; its drawing was not checked by eye in the production build. Rights, buyback and delisting chips are not on the Positions tab.

## New in v4.7.0

The release where the journal tells you what your own record can and cannot prove, the Live Desk gets a Positions view and a stream, your stops can reach your phone, and three more brokers can be pulled directly.

| Upgrade | What it gives you |
|---|---|
| **The Clinic tab** | The Edge Clinic hub opens on a new **Clinic** tab. Per segment, per setup and per setup grade it states how strong the evidence in your own closed trades is — the mean R with its interval, **how many more trades a cell needs**, what costs take out of it, whether the problem is win rate or payoff, and whether an edge is fading — and it checks the best cell against luck across every cell it tested. It never states a P&L you "would have had". It is computed off the page and cached per account ("Computing the Clinic" shows once while a fresh report is built). **Free:** the whole-book evidence grade with its "trades still needed". **Pro:** the full report, a weekly note, and 20-trade **experiments** you start on a cell (counted from the day after you start). |
| **Setup grade and intra-trade range** | Two optional fields on a trade: a **setup grade** (A+ / A / B; blank = ungraded) and the **intra-trade high and low**, typed by you. A typed range is preferred over end-of-day bars only when it contains your entry and exit. |
| **Use my journal (Sizing Lab, Pro)** | On the Kelly tab, one click fills the **win rate and payoff measured from your own trades that carry a real risk** (a recorded stop or a typed risk) and prints the Clinic's ceiling for that slice beside it. Your Kelly fraction is never changed. It needs **30** such trades in the slice you pick — whole account, a segment, or a segment and setup, optionally the last 12 months (counted by the day a trade was exited) — and is refused in the All-accounts view. If your trades were imported without stops it reads "0 of N … 30 needed" until you record them. |
| **A sizing ceiling stated per 1R** | The ceiling on the Clinic's sizing card, and beside "Use my journal", is a share of capital at risk per trade where the risk is **1R**: half the Kelly at the lower 95% bounds of your win rate and payoff, divided by your average loss in R at its upper 95% bound, and **never higher than half the empirical Kelly** of your own R outcomes. Where either half is unsupported it says "the data does not support sizing up" or states no ceiling — never a guess. The Lab **marks** a Kelly fraction that puts more at risk than this ceiling and never clips it; the Lab's own Kelly row, from the win rate and payoff you type, stays the classic formula. |
| **The Live Desk's Positions tab** | `/live` now has **Charts** (unchanged, the default) and **Positions**: every open position ordered by money deployed, its stop and where the stop came from, the stop → mark → target strip, results and bonus/split chips, a near-stop tint. **Enter** opens a large card with the arithmetic in words and links to the chart, the Sizing Lab, Edit levels and the trade's own record. Facts are free; risk at stop, R, heat share, the 30-session zone chart, industry concentration and the inline calculator are **Pro**. |
| **Fixed: an option or future row no longer reads its underlying's bars** | A stock option or future on the desk took the cash scrip's previous close, day change, ATR (stop distance in ATR, the near-stop tint, the ATR stop), relative volume, distance from the high, sparkline and detail chart as its own — so a ₹20,000 option could show the underlying's move as its own unrealised figure. Those figures are now **blank for a derivative row**, and it is left out of the since-the-close comparison, on Charts and Positions alike — as an index option always was. |
| **Telegram stop / target alerts (Pro)** | A switch of its own on the Telegram card. While Vyuha is open — minimised included — and only during each position's own market session, the live feed you picked is asked for your open positions' prices **about once a minute**; when a recorded stop, trailing stop or target is crossed, your own bot gets one message: symbol, the price it was checked at, the level and how far through it the price is, the time, the feed's name and — when you keep more than one account — the account's name. **Never a quantity or a rupee figure; at most 20 alerts a day, then one summary line.** A stale or zero-volume price never alerts, pre-open and Muhurat never do, commodity and currency positions are never checked, and the end-of-day feed gives none. Upstox and Angel One price equities only, so alerts on futures and options need the OpenAlgo bridge. **Alerts stop after 31 December 2026** — the last day the bundled market calendar covers — until an update bundles the 2027 holiday list; the Telegram card says so. |
| **The OpenAlgo feed streams** | Opt-in, as before. During the live window the desk holds **one streaming connection** to your own OpenAlgo — its streaming port **8765** on the same machine (`127.0.0.1` unless you entered another address), or the **Streaming address** you save on the OpenAlgo connection under Import (copy `WEBSOCKET_URL` from its `.env` when you run more than one instance; it must name the same machine as the bridge, and `localhost`, `127.0.0.1` and `::1` count as one machine). Streamed prices read **"Last traded"**; the slider in Settings → Live feed becomes the **Fallback refresh**, used only for a symbol the stream has not priced for 30 seconds and while the stream is down. The strip says "Live · OpenAlgo stream" or "… poll". Changing the bridge's host clears a saved streaming address; switching account while the desk is streaming refreshes it once. |
| **Every live feed stops at the window's end** | At the end of the live window (**about 15:45 IST**) the stream and the polling stop, whichever feed you picked — OpenAlgo, Upstox or Angel One; the desk keeps its last prices and reads "not streaming". A desk left open no longer asks your feed all evening. |
| **Direct pulls for Fyers, Kotak Neo and Nuvama — not yet verified** | Each reads **today's trade book only**, behind its own consent sheet, and is labelled **"documented, not yet verified with a real account"** on its card, its help card and every trade it brings in — check them against your contract note. **Fyers:** App ID + secret once, then one browser login a day and a paste of the address it lands on. **Kotak Neo:** Trade API token, mobile, UCC, MPIN and TOTP secret saved once (encrypted); a fresh login at every pull; it can join the launch auto-pull; each trade notes that an order placed through Kotak's Trade API was charged ₹0 brokerage, which a fill cannot show. **Nuvama:** API key + secret once, then a browser login and a paste of the request id; the session lasts until the earlier of 8 hours or 00:30 IST. Currency and NCDEX fills are refused and named. The Kotak Neo and Nuvama pulls follow no redirect: an answer that points elsewhere is refused in words, and nothing is sent to the address it named. |
| **Currency derivatives are refused at import** | Vyuha has no charge profile for currency, yet a USDINR future or option used to be folded into NSE or BSE and charged equity-F&O STT and stamp duty (on Kite pulls and Zerodha files since 11 July 2026; the Angel One, Upstox, OpenAlgo and Dhan paths did the same). Now **every pull refuses it** — Kite (CDS and BCD), Angel One, Upstox, Dhan (its trade history and today's positions), OpenAlgo and the three new ones — and so does **every file import, the column mapper included**: a row is refused when its own segment or exchange cell states currency, or when its contract name reads as one of the seven exchange-traded pairs (USDINR, EURINR, GBPINR, JPYINR, EURUSD, GBPUSD, USDJPY). The row is counted and its contract named, "currency derivatives are not priced by Vyuha". A Dhan Global Transaction Report with a currency bill no longer fails as a whole file. **Rows you imported earlier keep the charges they were stored with** — nothing is re-priced, and importing the same file again refuses the row rather than correcting it; delete those trades to remove them. **A currency position still open from an earlier import will not close itself**, because its sale is now refused: the refusal note names it, for you to close or delete by hand. |
| **The duplicate check meets a contract written two ways** | When two of your sources for the same broker print one contract differently, the cross-source check now matches them by underlying, month, strike and type as well as by the exact name — **for every broker**. **You may see the duplicate dialog where you did not before**, and the launch **auto-pull skips those rows** as collisions — they wait for you on the Import screen. |
| **"Pulls missed since …" for Angel One and Upstox** | The connect card now says when a pull day was missed for every broker whose pull reads today only — new for Angel One and Upstox — and that the days between come from the broker's file. |
| **A lighter dashboard** | The dashboard ships its figures, not your book: 13.1 MB → 0.75 MB on a 25,001-row book. **Its filters now live in the address bar**; the CSV export is fetched when you click it. Figures unchanged. |
| **`/reports/itr` counts exited IPOs** | Exited IPO allotments are now in the ITR pack's capital gains, as they already were on `/reports/tax` — **your ITR pack's figures can move** if you exited an IPO. Their STT is not yet added back on either page. |
| **After the update, a closed feature says why** | When the feed you chose in Settings is not the one running — a disclosure waiting to be re-accepted, for one — `/live` says so, gives the reason and links to Settings → Live feed, instead of dropping to end-of-day prices without a word. The Import screen's OpenAlgo section states why it is closed (the disclosure, or the integration switched off) instead of vanishing, if you have a saved instance. On the Telegram card, switching the alerts on no longer leaves a stale "alerts are off" or "Paused" line beside them. |
| **Also fixed** | Market Atlas industry cohorts no longer fall up to the sector when your instruments carry the bundled sector label (a tag that agrees keeps its industry; one that disagrees stays yours). **Edit levels saves only the fields you changed**, so an untouched save no longer rewrites a stop. The dashboard's week-on-week delta is computed on IST dates. A restore from a backup made before v4.7.0 abandons a Clinic experiment whose account the restore removed. |
| **Re-accept four disclosures, once** | **Telegram v2 — your end-of-day digest pauses** until you re-read it (a one-time strip on every page says so). **OpenAlgo v5 — its trade pull and its live feed** both stay closed until you re-accept. **Upstox and Angel One feeds v2** — each feed stays closed until you re-accept, and the desk uses the end-of-day price meanwhile. Nothing new is sent until you accept. |
| **Upgrades in place** | A v4.6.0 journal opens straight into v4.7.0. **Two database upgrades (0079–0080)** are applied on first launch: 0079 adds the setup grade, the intra-trade range and the Clinic's experiments and cache; 0080 adds the alert settings and the alert receipts (the receipts are machine state, not in a backup). No money figure already stored on a trade moves. Before either runs, the app writes a full copy of your database to `backups\pre-migrate-<timestamp>.sqlite` in your data folder; **take your own backup first, as always**. The installer runs the v4.6.0 uninstaller once first, and that one is the guarded uninstaller: ticking "Delete the application data" still erases the data folder, but only after your journal and licence key have been named and copied to `Documents\Vyuha-backup-<date>`, and Cancel leaves everything as it is. |

*v4.7.0 shipped for Windows only; since 19 November 2026 Vyuha is sold for Windows and macOS — see New in v4.8.0.*

**Not in this release, said plainly.** The Windows installer is **not code-signed**, so
Windows SmartScreen warns once ("More info → Run anyway"); that is expected. The Mac app is **not signed or notarised by Apple**, so
the first time you open it macOS says it cannot verify the developer — open System Settings → Privacy & Security and click
"Open Anyway" (on macOS 14 and earlier, Control-click the app → Open also works). The **Fyers, Kotak Neo and Nuvama pulls are not yet
verified** against a real account, and Fyers' history range is not read (today only). **Kotak Neo and Sahi files** still go to
the column mapper. The alerts, the three new pulls and the stream are proven against stand-ins, not against a real connection.
**Alerts stop after 31 December 2026** until the 2027 NSE holiday list is bundled. **Currency rows imported before v4.7.0 are
not re-priced**, and a broker file's own summary or footer total can still include the charges of currency rows this release refuses.
A currency contract is recognised by a stated currency segment or venue, or by a name Vyuha reads as one of the seven pairs; a file
that states neither is not caught, and a currency trade typed in by hand is not refused.
Rights, buyback and delisting chips are not on the Positions tab. No new dependency.

## New in v4.6.0

The release where the journal learns the market's real clock, two more brokers import themselves, every listed stock carries the exchange's own industry, and a covered short is stored as a short.

| Upgrade | What it gives you |
|---|---|
| **Fyers and Nuvama — eight brokers now auto-detect** | **Fyers:** the tradebook imports as trades (the mirror row Fyers prints beside every fill is skipped, never imported) and the Realised P&L file is kept as the broker's own figures on Broker Truth. A Fyers file is recognised **only when its filename contains "fyers"** — the file itself never names the broker, so a renamed file goes to the column mapper, which asks. **Nuvama:** the P&L report's realised and unrealised lines import as trades, with the brokerage, GST, STT, stamp and exchange charges **Nuvama billed stored as stated**. Rate cards ship for **Fyers Standard (up to ₹20 an order)** and **Prime (up to ₹15)** and for **Nuvama Lite Plus** and **Elite**, read from the brokers' own pricing pages; pick the plan per account in **Settings → Accounts**. Both brokers' **F&O and MCX rows are verified** against real exports; **equity rows are UNVERIFIED** — they import with a warning asking you to check them against your contract note. |
| **The market's real clock** | One bundled, effective-dated **market calendar** now answers every timing question: SEBI's **Closing Auction Session** from **3 August 2026**, the F&O session to **15:40**, the revised pre-open from **7 September 2026**, the NSE holidays, Budget Sunday and Muhurat. The day's mark waits for the **official close** — **15:36** for a closing-auction stock, **15:31** for any other stock, **15:45** for an F&O contract — so a pre-auction price is never saved as the close. A fill between 15:30 and 15:40 is no longer flagged "outside the session", and the sidebar's market dot is shut on a holiday. `/instruments` shows the calendar's as-of date, the date it covers through and its sha256. |
| **The exchange's own industry, and AMFI's cap band** | A bundled **stock universe** gives **5,450 of 5,482** listed equities (99.4%) the NSE/BSE **four-level industry classification**. **AMFI's half-yearly rank is the cap band** (large / mid / small); an NSE Emerge stock shows a blank band with **"SME — not ranked by AMFI"**, never a guess, and Nifty size-index membership (where "micro" lives) is its own separate lens. A sector you tagged yourself is never overwritten. A stock whose ISIN changed at a face-value split follows to its new ISIN. `/instruments` shows the universe's and the NSE index map's as-of dates and sha256. |
| **Market Atlas v3** | **Industry cohorts** (falling back to the sector when an industry is too thin, always stating "n of m priced"), **median** group returns with the mean behind a labelled toggle, **one rotation table** at sector or industry for 1w / 1m / 3m / YTD, **relative strength against the market median**, breadth per group and per AMFI band, the breadth **on the days you opened your positions**, an index-membership filter, and a list of what the Atlas does **not** compute. Below 30% coverage a tile shows its coverage instead of a number. The regime thresholds are **editable in Settings** and travel with your backup. With the end-of-day download switched on, **missed sessions are topped up** — at most ten files per app open, under the same consent, re-checked before every file. |
| **Three analytics hubs** | **Edge Clinic** (Setups · Discipline · Scaling & Replay), **Capital & Expiry** (Return on Margin · Expiry — the Expiry tab hidden for an equity-only workspace) and **Costs** (Charges & MTF Leak · Broker Costs). The Analytics menu goes from ten entries to six; every old address still opens the right tab, and a saved sidebar order carries over. |
| **Help, rewritten task-first** | `/help` opens on a search box over topics that fold by category; a topic opens in a **large-text dialog** with a few steps, a watch-out and related topics, and one Escape closes it. A **"?"** in every page header opens that page's topic, glossary terms explain themselves on hover, **`?`** opens a keyboard-shortcuts sheet, and the command palette finds help as you type. A **getting-started strip** on the dashboard — account made, trades imported, charges plan set, a stop recorded, a backup taken — disappears once all five are done or you dismiss it. |
| **A covered short is stored as a short** | A trade now records **which side opened it** wherever its fills, dates or notes say so. An overnight F&O sale covered by a later buy **in the same file** becomes **one closed short** (with a Data Quality line naming the other reading), filed in the **financial year it was covered** on every tax surface; a sale nothing covers stays an opening sell. A short pair imported before v4.6.0 — an opening sell plus an open buy — is listed in Data Quality and joined only when you confirm it. **Return on Margin** and the **Signal book** now read the side, so a short option is no longer priced or judged as if it were bought. |
| **A faster `/trades`** | The KPI strip and the side panels no longer read your whole book to draw — measured on a 25,001-row book, where that read was the page's largest cost. |
| **Tax follow-ups** | The **AIS reconcile** states a staged position's purchases **per entry fill**, each in its own financial year. **Harvest's** STT split counts **one trade per ladder**, with its fills listed beneath. The **31-Jan-2018 FMV editor** lists **one row per scrip** for the tax person, and one save sets every eligible lot of it — a partly-sold pre-2018 ladder can be edited at last. Upstox's **~₹1** difference from a contract note is explained where it shows: the contract note rounds STT once, Vyuha rounds it per trade row. |
| **Fixed: the ITR pack's grandfathered gain** | `/reports/itr` read the **per-share** 31-Jan-2018 FMV as a **total**, so a pre-February-2018 lot with an FMV entered showed too large a long-term gain on the ITR pack, Schedule CG/CFL and the export — in one worked case (100 shares bought in 2016 at ₹100, FMV ₹250, sold for ₹30,000) **₹20,000 instead of ₹5,000**. It now agrees with `/reports/tax`. The FMV editor also said "closing price"; the Act says the **highest price quoted on 31-Jan-2018** — **if you entered a close, check it.** |
| **Fixed: Paytm Money and Groww ladders sum to their position** | A fill split across two positions was handed to both, so a ladder could state more shares than its position. Each fill is now allocated once, and some positions that used to arrive as staged ladders now arrive as single rows. The positions' own quantities, values and P&L are unchanged. **A book imported before v4.6.0 keeps its old ladders:** Data Quality lists them as **"Staged positions whose fills do not add up to the position"** — delete the position, then re-import the same file, and this version writes a ladder that sums to it. Until then those positions' fill lists and per-fill tax rows are the old ones. |
| **Also fixed** | A basis write on a staged position is refused (it would leave the fills contradicting the position); the Atlas cap band resolves on a fresh install; the getting-started **"Charges plan set"** step can tick; the broker counts on screen are derived from the importer list, never typed. |
| **OpenAlgo: 2.0.2.6 or later** | Vyuha reads the running version from your own OpenAlgo and refuses a pull below **2.0.2.6** with the upgrade steps. A sandbox (Analyzer-mode) tradebook, an exchange Vyuha cannot price (NCO, NCDEX) and a zero-quantity MCX row are refused, never guessed. **Fyers** can be pulled through OpenAlgo; **Nuvama** cannot. If you use OpenAlgo you are asked once to re-acknowledge its disclosure (**version 4**). **OPENALGO_SETUP_GUIDE** in this package gains the version-and-upgrade section. |
| **Upgrades in place** | A v4.5.0 journal opens straight into v4.6.0. **Four database upgrades (0075–0078)** are applied on first launch: 0075 moves a Telegram digest time still at the old **15:35** default to **15:45**, after the F&O close (a time you typed is left alone); 0076 adds the Atlas regime thresholds; 0077 adds the side column, and a one-time data fix states each existing trade's side from its own dates and notes (blank where they cannot tell); 0078 adds the **16 Fyers and Nuvama margin rows**. The first start also adds the **280 Fyers and Nuvama rate rows**. A row you added or edited yourself is never touched, and no money figure already stored on a trade moves. Before any of it runs, the app writes a full copy of your database to `backups\pre-migrate-<timestamp>.sqlite` in your data folder; **take your own backup first, as always**. The installer runs the v4.5.0 uninstaller once first, and that one is the guarded uninstaller: ticking "Delete the application data" still erases the data folder, but only after your journal and licence key have been named and copied to `Documents\Vyuha-backup-<date>`, and Cancel leaves everything as it is. |

**Not in this release, said plainly.** There is **no macOS build** — Windows only *(true of that release; since 19 November 2026 macOS is sold under the same licence — see "New in v4.8.0" above)*. The installer is **not code-signed**, so
Windows SmartScreen warns once ("More info → Run anyway"); that is expected. **No network host** is added: the market calendar,
the stock universe and the index map are build-time snapshots, and the Atlas top-up reads the same NSE archive, under the same
consent, as the end-of-day download. **Kotak Neo and Sahi** still import through the column mapper only. **Fyers and Nuvama
equity rows** are unverified until a real equity export has been seen; Nuvama's per-lot option fees are estimated per order,
which under-estimates a multi-lot order's estimate (a bill Nuvama stated is kept as stated); Nuvama publishes no MTF interest
rate and none is invented. The **2027 NSE holiday list** is not yet published, so the calendar covers 2026 — Data Quality says
so from 60 days before its end. The **Clinic** tab of the Edge Clinic hub arrives in v4.7.0. **F&O contract notes** are still
not read. Charges already stored on trades are not rewritten by any of this.

## New in v4.5.0

The release where a sale closes the position it sold, and where the tax pack knows whose accounts it is reading.

| Upgrade | What it gives you |
|---|---|
| **Auto-close is on** | A sale imported for a holding you already hold now **closes that holding FIFO** instead of landing as a second, unrelated row. Each import carries a **"Keep sells as separate rows"** toggle if you would rather it did not, the result card after an import **names what it closed**, and an **Un-close** action on `/trades` puts a closed pair back as it was. A sale with no date closes nothing and is listed in Data Quality. |
| **Upstox pricing follows your plan** | Upstox sells two plans — **Basic (₹20 an order)** and **Plus (₹30 an order)** — and you say which one an account is on in **Settings → Accounts**, with the date it started. Every Upstox **delivery estimate** now prices at **min(₹20, 2.5%)** (it was 0.1%, which under-billed every order below ₹20,000) and the DP charge at **₹20** per scrip per day on sells. **A bill your broker's own file stated is kept as stated** — only estimates move. |
| **Tax is per tax person** | Every account carries a **Tax person** field (a name or PAN), and accounts sharing it are taxed together. `/reports/tax`, the ITR pack, Harvest and the AIS reconcile read **one tax person's accounts**; with "All accounts" selected across two people you get a **person picker** and no figure until you pick. Every export states the scope it was taken on in its first line. |
| **The bundled NSE ETF list** | A snapshot of NSE's own published ETF list — **350 ETFs**, with its **as-of date and sha256 shown on `/instruments`** — decides an ETF's **STT** and its **capital-gains asset class**. A gold, debt or global ETF is no longer charged and taxed as an equity share; an ETF the list does not carry is flagged in Data Quality rather than guessed at. |
| **Capital-gains heads by transfer date** | The head, rate and exemption of a gain come from **one band table, each band citing the Act that set it**, chosen by the date of the transfer. Holding periods count in **calendar months** instead of 365 days — **this moves the short-/long-term line by up to two days for every equity trade**, and a sale exactly 365 days after the buy is short-term. The **ITR-2** item code for s.111A is **A2** (it had been A3, which is an ITR-3 row). **STT is added back** in the capital-gains buckets, and MTF interest and pledge charges carry a **"not deducted"** line stating the figure is a floor. |
| **A partly-sold staged position is taxed when it sold** | The fills of a staged ladder are now realised **in the year they were sold**, per consumed tranche, instead of waiting for the ladder to close. **A ladder whose fills straddle 31 March moves part of its gain to the earlier year.** A closed ladder still reconciles to the aggregate on its parent row. |
| **Dhan rows regroup under tickers** | A Dhan GTR or P&L file's scrip names resolve to **tickers** for display, so the same stock's rows group together; the raw name is kept on the row. |
| **A broker-stated bill survives a re-tag** | Re-tagging a trade that was imported from a file stating its own charges now **keeps those charges** rather than re-pricing them from the rate card. This applies to **imports made from this version on**; a row imported before v4.5.0 still re-prices on a re-tag. |
| **Upgrades in place** | A v4.4.0 journal opens straight into v4.5.0. **One database upgrade (0074)** is applied on first launch — it adds the account's broker-plan columns and moves no money figure. Before it runs, the app writes a full copy of your database to `backups\pre-migrate-<timestamp>.sqlite` in your data folder; **take your own backup first, as always**. The installer runs the v4.4.0 uninstaller once first, and that one is the guarded uninstaller: ticking "Delete the application data" still erases the data folder, but only after your journal and licence key have been named and copied to `Documents\Vyuha-backup-<date>`, and Cancel leaves everything as it is. |

**Not in this release, said plainly.** There is **no macOS build** — Windows only *(true of that release; since 19 November 2026 macOS is sold under the same licence — see "New in v4.8.0" above)*. The installer is **not code-signed**, so
Windows SmartScreen warns once ("More info → Run anyway"); that is expected. **No network host** is added by this release: the
ETF list and the index map are build-time snapshots, and the app contacts nothing to read them. The broker-stated-bill marker is
written by **new imports only**. **F&O contract notes** are still not read; only the equity ones, from Groww and Upstox. Capital
gains are still **blank where an input is missing** rather than invented: there is no cost-inflation index, so an indexed s.112
figure is blank; a year holding a slab bucket or an undetermined row gets **no capital-gains total**; and the head of an ETF the
bundled list does not carry, or of a hybrid underlying, reads blank with a Data Quality warning. Charges already stored on trades
are not rewritten by any of this.

## New in v4.4.0

The release where four more of your broker's own files import themselves, the chrome moves where you want it, and every
metric shows its working.

| Upgrade | What it gives you |
|---|---|
| **Zerodha Console ledger** | The funds ledger exported from **Zerodha Console** imports. Every entry's Net Balance reconciles against the opening balance, and the closing balance matches the statement's own. |
| **Groww balance statement** | The statement from Groww's **Cash & Ledger** screen imports, across its **18** segment types. Its rows are sorted by settlement date but not by posting order within a day, so each row is placed by its own balance rather than by where it sits in the file — that is what makes a 447-row statement reconcile with no breaks. |
| **Groww and Upstox contract notes — equity** | The **equity** contract note of either broker imports its fills, its charges and its net obligation. A Groww note's BSE fills whose 19-digit order number wraps onto a second line are re-joined rather than dropped. **F&O contract notes are not read** in this release; only the equity ones. |
| **Upstox F&O lands as option contracts** | An Upstox trade report's F&O rows are read with Upstox's own grammar (European Call/Put, FON/FOB, BSX = SENSEX, dd-mm-yyyy expiry), so **NIFTY** and **SENSEX** option trades land as **options** and are charged as options instead of as equity. |
| **The sidebar resizes** | Drag the sidebar's edge between **180 and 420 px**, or focus the handle and use the arrow keys; **double-click resets** it to the default. The width is remembered **on this device**, and it is re-clamped on every read, so a width saved on a wide monitor still leaves room on a narrow one. |
| **Appearance has its own Save** | The **Appearance** block now sits at the **end** of Settings and saves on its own, so a theme change no longer depends on another section's save. |
| **A new default card order, and Rearrange** | Most pages open in a new default card order. **Settings** and the **Dashboard** — and only those two — gain a **Rearrange** button that **moves** sections into the order you want; nothing is hidden or added, and the order is kept **on this device**. |
| **The per-trade risk cap is per segment** | The cap that sizes a trade with no plan stop can now be set **per segment** on top of the global one. **Avg R moves on imported trades that carry no plan stop wherever a segment cap differs from the ₹9,500 default** — that is the point of the setting, and editing a cap re-prices those trades. A limit that was never set reads **"—"** rather than an invented number, and a breach check for a never-set segment follows the global cap as you have edited it. |
| **Avg R says where its R came from** | Beside Avg R, everywhere it is printed — inside the exported **share-card PNG** included — is the split between R derived from your **plan** stop, R you **typed**, and R sized by the **default cap**. |
| **A per-lot line on F&O rows** | Where the lot size is known and the quantity is a whole number of lots, an F&O row also states **"1R = ₹X per lot"**, with the lot size and the date it was read from. A row whose lot size cannot be established reads "—" rather than guess. |
| **Profit factor, after charges** | The headline profit factor is computed **after charges**, and a drill-down reproduces it from the same winners' and losers' net figures it divides. A **per-segment table** sits beside it, free on every copy. |
| **Annualised on the NSE calendar** | Ratios annualise over the trading days in the bundled NSE calendar — **245 sessions in 2026** — instead of a 252 convention. On the same trades, **Sharpe, Sortino and volatility read about 1.4% lower and alpha about 2.8% lower** than in 4.3.0, and the Monte Carlo horizon is 245. **CAGR, Calmar, total return and drawdown are unchanged**: they are calendar-day figures and never used the 252. |
| **One dated risk-free rate** | Settings holds a single risk-free rate with the date it applies from, **7%** by default, replacing three rates that were hard-coded in separate places. |
| **Empty figures read "—", and every explainer was rewritten** | A figure with no denominator prints a dash instead of 0. Every metric explainer now works the figure out from **your own arithmetic**, and any statement about other traders carries a **cited source**; the invented "healthy" bands are gone. |
| **Four fixes** | The **Outcome lens** states **"Share of trades"** — it is a count, and it says so. Every **trade-form number** goes through one rule: "1,23,456.50" is read as written, ".5" gets its leading zero, and an ambiguous "14,48" is **refused** rather than guessed at. Closing a **stale lot** refuses an unreadable stored date instead of joining it at zero days of interest. The **Signal book** has its help entry. |
| **The monthly plan** | Pro — Monthly is **₹999 for your first month** as a launch offer, then **₹1,499 a month**. **Pro — Annual (₹7,999/yr)** and **Journal — Lifetime (₹29,999)** are unchanged. It is given on request — message us and a one-month key is issued; nothing auto-renews and no card is stored. (historical price) |
| **Upgrades in place** | A v4.3.0 journal opens straight into v4.4.0. **One database upgrade** (0073) is applied on first launch: it adds columns, and it moves **no money figure and no risk cap** — an install whose cap was never edited stays at ₹9,500 and a cap you edited is left exactly as you set it. Before it runs, the app writes a full copy of your database to `backups\pre-migrate-<timestamp>.sqlite` in your data folder. Upgrading from **v4.2.0** applies **0071, 0072 and 0073** in order. The installer runs the v4.3.0 uninstaller once first, and that one is the guarded uninstaller: ticking "Delete the application data" still erases the data folder, but only after your journal and licence key have been named and copied to `Documents\Vyuha-backup-<date>`, and Cancel leaves everything as it is. |

**Not in this release, said plainly.** An execution that closes a position your journal already holds is **not** matched
against it automatically — an imported or pulled exit still lands as its own row, and Data Quality is where you join the
two. **F&O contract notes** are not read; only the equity ones, and only from Groww and Upstox. Kotak Neo, Sahi and
Paytm F&O files still belong to the generic column mapper, where you say whose file it is. **Rearrange** is on Settings
and the Dashboard only, it moves sections and never hides or adds one, and the order is stored on this device rather
than in your journal — the same is true of the sidebar width. Tabs are not movable. No Greek changed, there is no
scanner, there is no post-tax view and no benchmark series. The Upstox and Angel One price sources still price equity
positions only. Telegram messages for a stop or target are not built and are not part of Pro. The rate card is still not
exact everywhere: a date before the earliest schedule verified from the exchanges' own circulars (NSE before 1 January
2021, BSE cash before 1 March 2021, BSE options before 20 August 2019) takes that earliest schedule; the card has one
BSE index-option rate, which follows Sensex and Bankex; MCX charges are unchanged; other BSE stock groups and BSE's own
investor-protection contribution are not modelled; and charges already stored on trades are not rewritten.

## New in v4.3.0

The release where the option legs you hold are named, and where the signal a trade was taken on is recorded beside it.

| Upgrade | What it gives you |
|---|---|
| **Option Strategies names your structure** | **Option Strategies** reads your open option legs per underlying symbol and names the structure they add up to, from a catalogue of **40 shapes**: verticals, straddles, strangles, condors, butterflies, ratios, backspreads, calendars, synthetics, the box and the jade lizard among them. A calendar or a diagonal stays one position. A symbol whose legs fit no single shape across two or more expiries is read per expiry. A stock or future you hold against the options is drawn into the structure, read-only. |
| **Every figure says how it was computed** | Each payoff is drawn at expiry from your entry premiums, intrinsic value only — no volatility and no time value. A group that spans expiries is drawn at its nearest expiry with the later legs valued at intrinsic only, and its maximum profit reads "Not computed" rather than a confident number. The figures are **before charges**, stated once under the cards beside one note on STT at exercise. A cap reached only if the underlying settled at zero is labelled **"Computed at underlying = 0"**. There are no Greeks on this screen. |
| **The Options Help Desk — free** | A highlighted Options section in the Help Desk writes up all **40** structures: the legs, how the payoff is computed, who uses it and what it risks. It is free on every copy. Each strategy card carries a **How this works** link to its entry, and the command palette finds an entry by its name. |
| **The shelf, and what is Pro** | The grouping, the payoff curve and the gross figures are free for every book, and the sixteen shapes Vyuha named before 4.3 keep their names on the free tier. The other twenty-four names are part of Vyuha Pro: on a free copy a group matching one of them reads **"Custom (n legs)"** with a Pro chip. Also Pro is the **shelf**: eight tiles by default above your named groups. **Browse all (40)** opens the picker, where you select or unselect any tile, with **Undo**, **Redo** and **Restore defaults**. Your selection is kept with your settings and travels in your backups. |
| **The Signal book** | An option trade can now carry the signal it was taken on. The Add and Edit trade forms gain a **Signal** section — model, spot, zone, the open-interest and volume figures, a score, and the **T1 / T2 / SL** ladder, which pre-fills at +30% / +60% / −25% of your entry and is editable. Option Strategies opens on a **Signal book** tab listing every recorded signal with its option data; with Pro it also shows rule adherence against each trade's **own** levels, edge by model, direction and exit status, and ladder hit rates from the day's recorded high and low. Vyuha records the signal — it does not produce one: there is no scanner, no zone engine, no open-interest feed and no alerting here, and this release adds no network host of any kind. |
| **Trades already in your journal join the Signal book** | A trade whose note carries the signal in full is read into the book on first launch. A note that cannot be read in full is left exactly as it is. A signal you clear stays cleared — a later backup restore does not bring it back. |
| **Data Quality joins a held lot to the sale that closed it** | A sale of something your journal already held lands as a row of its own, so the position still reads open and the sale reads as a second position. Data Quality lists those pairs side by side, and **Close with the recorded sale** (for a short, *the recorded purchase*) closes the lot at that row's own price and quantity and moves the sale row to Deleted items. Nothing is typed except the date, and only when the sale row states none — it is pre-filled with the day the row was pulled, because the close date sets the charge rates, the holding period and any MTF interest. A partial pair, a sale recorded in several fills, a staged lot, a sale carrying your own journal entries, and a pair another closed trade may already have taken are listed **without** the button, with a link to Trades. |
| **Data Quality finds copies held in two accounts** | Two more checks: the same broker client connected in more than one account, and the same broker record held in more than one account. A duplicated record gets a **Remove the copy in …** button, which asks you to confirm once, and Vyuha checks again before it deletes anything. A duplicated connection links to Import instead. |
| **One broker client, one account** | Saving a broker connection whose client is already connected in another account is refused before anything is written, and the message names that account — the same tradebook pulled into two accounts is two copies of every trade. |
| **Dhan catches up after a gap** | Dhan's positions call returns today's book only, so a connection last pulled days ago used to lose every day in between. When your last successful Dhan pull was on an earlier day, the next pull also reads Dhan's trade history from that day to today — at most **90 days** back and 50 pages. A fill read twice is de-duplicated when it is saved. While the connection is behind, the Dhan tab says **"Pulls missed since …"**. |
| **Dhan names what it could not read** | A gap longer than 90 days is read for its last 90 days only, and the pull says which dates it did not fetch and that a Dhan tradebook imported for those dates brings them in. A pull that stops at the 50-page limit says so, with the dates that may be missing. The notice stays on the Dhan tab — whether the pull was yours or the auto-pull's — until you press **Clear notice**, and both the notice and the clearing are kept in the Audit Log. |
| **Streaks and drawdown read the day forwards** | The streak and drawdown figures sorted closed trades on the exit date alone, so trades closed on the same day were read backwards and runs that crossed a day boundary were joined or cut. A 42-trade options book read "8 wins, best 11W" where its entry order says 7 and 10. Closed trades now tiebreak exit date, then exit time, then trade id — on the dashboard and on Lenses alike. |
| **MTF financing states only what you recorded** | An MTF position bills interest only on the funded amount you recorded, and a staged position splits it across its tranches by value. A row with none recorded states no financing figure anywhere, says why beside the dash, and accrues nothing until you record one; closed staged rows priced before 4.3.0 keep the figure they already stored. The Equity Tracker's MTF funded figure is the funding every MTF row states, the broker comparison includes no financing cost for a row with no recorded funded amount and says so, and closed MTF trades with no recorded funding are listed on Data Quality for information. |
| **The trade editor keeps the bill your broker stated** | A notes-only save no longer replaces broker-stated charges with Vyuha's own estimate, the charge preview prices a row exactly as the save stores it, an un-exited IPO allotment is never billed purchase STT, and a staged position's charges are written only by its own ladder. Where a stored date is not a real calendar day, the editor says so and waits for a day rather than clearing the date on Save. |
| **A figure with no basis is blank, not zero** | A dashboard whose closed trades have no cost basis no longer shows a 0% win rate or a ₹0 expectancy — the figure is blank until a priced trade exists — and the edge report's win rate, confidence interval and expectancy per setup and per segment count only priced trades, the same rule as the dashboard. |
| **The spot chip opens an editor** | On **Portfolio Risk**, the `spot?` chip now opens a field where you type the underlying's spot in place. With nothing typed, it shows the latest end-of-day close on this machine, labelled **EOD close**, and the ITM/OTM badges read from it. A price you type is saved as that day's mark for the underlying and outranks the close. |
| **Smaller things you will notice** | The splash carries the line *Every warrior had a charioteer. Yours keeps count.* The Help Desk's text and every dialog's body text are one size larger. A pasted broker token's expiry is stamped in IST ("05 Sep 2026, 23:24 IST"). A percentage printed beside a rupee figure takes that figure's sign, and zero carries no sign. |
| **Charge rates repaired on first launch** | The desktop rate-card refresh had failed on every launch since v3.2.0; 4.3.0 repairs the F&O STT rates for dates before 1 April 2026 on first launch, adds the STT rates in force before 1 October 2024, dates the NSE and BSE exchange transaction charges and NSE's investor-protection fee by the exchanges' own circulars, and corrects today's NSE transaction charges and the BSE stock-option charge; charges already stored on trades are not rewritten. |
| **A monthly plan, on request** | Alongside Pro — Annual (**₹7,999/yr**) and Journal — Lifetime (**₹29,999**) there is now **Pro — Monthly: ₹999 for your first month as a launch offer, then ₹1,499 a month**. It is **given on request** — message us and a one-month key is issued; each month renews with a fresh key. Nothing auto-renews and no card is stored, so there is nothing to cancel: if you do nothing, the key simply lapses and the core journal keeps working. Move to Annual or Lifetime whenever you like. (historical price) |
| **Upgrades in place** | A v4.2.0 journal opens straight into v4.3.0. **Two database upgrades** (0071, the strategy-shelf preference; 0072, the optional signal column) are applied on first launch, they change no money figure, and before them the app writes a full copy of your database to `backups\pre-migrate-<timestamp>.sqlite` in your data folder. The installer runs the v4.2.0 uninstaller once first, and that one is the guarded uninstaller: ticking "Delete the application data" still erases the data folder, but only after your journal and licence key have been named and copied to `Documents\Vyuha-backup-<date>`, and Cancel leaves everything as it is. |

**Not in this release, said plainly.** An execution that closes a position your journal already holds is **not** matched
against it automatically — an imported or pulled exit still lands as its own row, and Data Quality is where you join the
two. The Upstox and Angel One price sources still price equity positions only: an option or future row under either says
so on the row, and valuing an option from its underlying's price is deferred rather than approximated. Telegram messages
for a stop or target are not built and are not part of Pro. The figures on Option Strategies are computed at expiry from
your entry premiums; they are not a forecast and not advice, and the Signal book reports what you recorded rather than
judging it. The day's high and low it reads are the whole session's range and not the range since your entry, and the
screen says so. The rate card is still not exact everywhere: a date before the earliest schedule verified from the
exchanges' own circulars (NSE before 1 January 2021, BSE cash before 1 March 2021, BSE options before 20 August 2019)
takes that earliest schedule; the card has one BSE index-option rate, which follows Sensex and Bankex, so Sensex 50
options — and, from 1 November 2023 to 13 May 2024, Bankex options and Sensex options other than the nearest expiry —
are charged at that rate; MCX charges are unchanged; other BSE stock groups and BSE's own investor-protection
contribution are not modelled; and charges already stored on trades are not rewritten.

## New in v4.2.0

The release where the Live Desk can be priced by credentials you already
saved — Upstox or Angel One — and where the close-of-session mark knows the
exchange calendar.

| Upgrade | What it gives you |
|---|---|
| **Upstox can price the Live Desk, on the token you already have** | **Settings → Live feed** gains a fourth source: Upstox. It is opt-in exactly like the others — its row here stays greyed until you have saved your Upstox **Analytics token** under **Import → Connect broker**, and it prices nothing until you pick it here — and it needs no new credential and no daily sign-in, because Upstox issues that token read-only and for about a year. While the desk is open Vyuha asks `api.upstox.com` for the instrument keys of the open positions of the account you have selected, **at most 500 of them**, every **1 to 5 seconds** at the interval you set, and for nothing else about them: no quantity, no entry price, no P&L, no account name. The prices stay on this machine — never uploaded, never resold — and nothing is written per tick: the one-mark-a-day rule below is unchanged. `PRIVACY.md` item 3 states the poll and names the host. |
| **One token, two jobs — and one way to break both** | The Live Desk source and the Upstox trade pull use the **same** Analytics token. You generate it once, in your own browser, at **account.upstox.com → Apps → Analytics**, and register your current IPv4 address under **Static IPs** as the import already asks you to. Generating a fresh one there **revokes the old one**, so a regeneration stops the import and the desk source at the same moment — paste the new token back under **Import → Connect broker** and both work again. Said here because one afternoon where both go quiet otherwise reads as two separate faults. |
| **Angel One can price the Live Desk too, and signs itself in** | **Settings → Live feed** gains a fifth source: Angel One. It is opt-in like the others — its row here stays greyed until you have saved your Angel One **client code, PIN and TOTP secret** under **Import → Connect broker**, and it prices nothing until you pick it here — and it needs no new credential. Vyuha signs in to `apiconnect.angelone.in` at most once a day while Vyuha stays open, again after a relaunch, after Angel One's 5 AM IST session flush, or when you re-save the credentials, and again when you switch the selected account, including to or from All accounts — it derives a one-time code from the secret you enrolled rather than sending the secret itself, so there is nothing for you to click. If a sign-in is refused, Vyuha tries at most three times and then stops until you re-save the credentials or relaunch Vyuha. If Angel One reports an accepted session invalid, Vyuha signs in at most three times in a row without a priced answer in between, and then stops until you re-save the credentials or relaunch Vyuha. While the desk is open it asks that same host — already the one the Angel One trade pull uses, so no new host is added — for the open positions of the account you have selected, **at most 500 of them**, in batches of **50 symbols** at about one request a second, and for nothing else about them: no quantity, no entry price, no P&L, no account name. `PRIVACY.md` item 3 states the poll. |
| **Angel One's refresh is set by the size of your book, not by a slider** | Angel One allows about one request a second, so the interval is arithmetic rather than a preference, and it is counted in **scrips** — the distinct symbols your positions come to, not the positions themselves, because two positions in one scrip are one price to ask for: **3 seconds** up to 50 scrips, **5 seconds** from 51 to 200, **10 seconds** from 201 to 500. The 1–5 second slider is therefore hidden under this source and replaced by one line stating the interval and the number of calls each refresh takes. Every other source keeps the slider exactly as it was. |
| **Equities this release, and the rows say so** | The Upstox and Angel One sources price **equity** positions. Futures and options rows are not priced by this feed: each shows the position's recorded close, or a dash when no close is recorded, and says so on the row — rather than showing a stale number as though it were fresh. |
| **When a feed is blocked, the desk says so — and one control puts it right** | A feed you picked can stop being allowed to run: its disclosure changed since you accepted it, or a backup was restored on a machine that never accepted it, so your consent is asked for again. **Settings → Live feed** then says the feed is blocked and the desk stays on end-of-day prices meanwhile. For the Upstox and Angel One feeds, **Review and accept** reopens that feed's sheet so you can read it and accept it again; for OpenAlgo, whose consent lives on the Integrations screen, the block is stated in words and you switch the integration back on under **Settings → Integrations**. |
| **The close-of-session mark knows the holidays** | The automatic mark already refused to write at the weekend. It now also refuses on an **exchange holiday**, from a holiday list bundled with this release — so a Diwali or an Independence Day no longer carries the previous session's price forward under that day's date. |
| **The OpenAlgo disclosure is asked once more** | If you had switched the OpenAlgo integration on, this release asks you to read and accept its disclosure again: one of its statements — that exchange holidays were not modelled — stopped being true with the row above, and a consent sentence that has become false about what is written to your journal is a new version rather than a copy fix. Nothing new is sent and nothing new is kept. |

## New in v4.1.0

The release where the Live Desk can be priced by a bridge you already run — and
where nothing about that is switched on for you.

| Upgrade | What it gives you |
|---|---|
| **Live prices from your own OpenAlgo bridge** | **Settings → Live feed** now offers three sources for the Live Desk: the end-of-day bhavcopy already on this machine (still the default), a mark you type, or the OpenAlgo instance you run yourself. The third one is opt-in and stays behind a disclosure you accept: it can be picked only once the OpenAlgo integration is switched on in **Settings → Integrations**, and picking it is a second, separate choice from the trade pull. While the Live Desk is open Vyuha asks *your* bridge — `http://127.0.0.1:5000`, your own machine, unless you enter another address — at the interval you set on a **1 to 5 second** slider, and the marks on screen change as the answers arrive, for as long as the desk is the screen in front of you. The connection opens when you arrive on it and closes when you leave it or switch to another tab. Vyuha adds no new internet host for prices and ships no market-data provider of its own. *Since v4.7.0:* during market hours the desk holds one streaming connection to that same machine — OpenAlgo's streaming port **8765**, or the streaming address you save for that instance on the Import screen (copy `WEBSOCKET_URL` from its `.env` when you run more than one OpenAlgo) — and receives prices as they change; the slider is then the **fallback** interval, used only for a symbol the stream has not priced for 30 seconds and for every symbol while the stream is unavailable. The stream carries your OpenAlgo API key once per connection and the same symbols and exchanges, and both it and the asking stop at the end of the live window (about 15:45 IST). `PRIVACY.md` item 3 states both. |
| **What each request carries — and what it does not** | One request holds your OpenAlgo API key and the **trading symbols and exchanges of the positions you have open**, at most 500 of them. Your quantities, entry prices, stops, P&L and account names are not in it: the bridge is told which scrips to price, never how much of them you hold or what you paid. Checking the connection calls OpenAlgo's `/funds` endpoint once, and the desk does the same each time it opens and each time its price stream reconnects — the cheapest call that proves the address and the key are both right. It is the same bridge and the same key, nothing further is sent, and Vyuha keeps nothing from the answer but that it replied, and how quickly. The polling starts when the desk opens and stops when it closes; nothing runs in the background. *Since v4.7.0:* the one exception is **Telegram stop/target alerts** (Pro, off until you turn them on behind their own disclosure). While they are on, Vyuha also asks the same bridge about once a minute during market hours while Vyuha is open on any screen, minimised included, for the prices of every account's open positions that carry a recorded stop, trailing stop or target — with the same API key and the same symbols and exchanges, and still nothing about your book. |
| **Prices refresh on screen — ticks are never written** | Your journal does not become a tick database. **One mark per position per day** is saved: the last price of the session, or the price when you press **Save today's mark**, whichever comes first — and every figure derived from that mark is dated to the day it belongs to. The close-of-session mark is written by the app itself: the desk reconnects its price stream once at 15:36 IST while it is open and each position's mark is written then (from 15:31 for most stocks, 15:36 for F&O stocks, whose close comes from the closing auction), or the next time you open the desk that day. The button is only the earlier of the two, and neither of them writes anything at the weekend or on an exchange holiday. A price you type yourself is that day's mark: the automatic close-of-session mark does not overwrite it, and typing after the close replaces the automatic one; any bhavcopy applied for that day — the Auto-MTM job if you have switched it on, a file you drop or paste yourself, or the history backfill — replaces it with the exchange close. Whether a mark already exists is decided per symbol per IST day, so a second account's open positions get their own mark on the same day. If the feed stops, the desk keeps the last mark it had, labelled with its own date, rather than blanking or guessing. Your broker's API session expires every day and has to be signed in again at OpenAlgo's own screen; that is the broker's rule, not Vyuha's. When the bridge cannot be reached or has no key, the desk shows a **once-a-day reminder to reconnect** — once that day, not on every visit. |
| **The disclosure is re-read on every install** | The OpenAlgo disclosure moves to version 2, with a new section — *What the live price feed does* — covering the cadence, what a request carries, the `/funds` probe and when it is sent, the address, and the fact that ticks are never written. Because the version changed, an existing acceptance is no longer current: nothing pulls and nothing polls until you read it and accept again. `PRIVACY.md` states the poll in item 3, beside the broker pull it belongs with — the list of network requests is still exactly four kinds, because this is the same kind: your own broker bridge, only when you switched it on. |
| **The results date you record, on the desk** | **Instruments** gains a **Results dates** card: type the date a company reports against its symbol, search to find any symbol, and clear it as easily. The Live Desk then shows **"Results in N days"** — or *Results today* / *Results tomorrow* — on the row and in the detail pane, **free on any copy**, because it is a date fact about the company, like the symbol itself. A date that has gone by stops counting rather than reading backwards, and the date stays on your record either way. **Nothing fetches this**: no calendar is bundled and no website is contacted — it is there because you typed it, and the desk states the distance and stops. |
| **Both volatility variants, side by side** | In the Sizing Lab's **Volatility · Turtle unit (N)** tab, a **Turtle unit (N) ⇄ Varsity (% volatility)** switch puts the two variants beside each other with their sizes and their formulas, each panel headed by the variant that produced its number — because the two divide different budgets by the same ATR, and a size printed without its variant is ambiguous by exactly that ratio. The seven tabs are unchanged, and so is every link into them. The tab's own description of the % volatility method has been corrected: it does not always return the larger quantity, and it now states the ratio that actually relates the two. |
| **The Market Atlas says which map it grouped by** | The Sectors tab now prints, beside each bundled classification map's as-of date, the **sha256 of that map's canonical JSON, as the app loaded it — not of the file on disk**, so two machines can be compared at a glance and a hand-edited map cannot hide behind the date it was edited from. The two differ because the file carries its own formatting; running `sha256sum` on the file will not reproduce the figure on screen, and that is expected rather than a sign of tampering. The full digest is in the tooltip, which says the same thing. |
| **The heat tile shows both sides of the strip** | Portfolio heat (Pro) adds **"Locked in at stop"** — computed from the rows whose stop already sits beyond entry, and what they would give back if every stop is hit. It is stated on its own line and never netted into heat, because a winner must not cancel another position's real risk. |
| **Upgrades in place** | A v4.0.0 journal opens straight into v4.1.0. **One database upgrade** is applied on first launch, and before it the app writes a full copy of your database to `backups\pre-migrate-<timestamp>.sqlite` in your data folder. The installer runs the v4.0.0 uninstaller once first, and that one is the guarded uninstaller: ticking "Delete the application data" still erases the data folder, but only after your journal and licence key have been named and copied to `Documents\Vyuha-backup-<date>`, and Cancel leaves everything as it is. |

**Not in this release, said plainly.** Telegram messages for a stop or target
are not built and are not part of Pro; they become their own release after
v4.2. Native Upstox and Angel One price feeds are v4.2 — until then the app
names them and refuses with the reason instead of pretending. Kelly still uses
the win rate and payoff you supply; nothing is inferred from your journal yet.

## New in v4.0.0

The Live Desk release. Three new screens, and the part of them that is your own
record — your open positions, their marks and their P&L — stays free.

| Upgrade | What it gives you |
|---|---|
| **Live Desk — every open position on one screen** | A new screen (**Live Desk**, at the top of Positions) lists what you still hold, the mark Vyuha has for each name, and the profit or loss that follows from it. Every row names the mark it was priced from — **End of day** with the session date for a bhavcopy close, **Stored mark** for a price you typed in (undated in v4.0.0; from v4.1.0 a typed mark is that day's mark, stored one row per symbol per IST day), a bare **End of day** when only the trade's own closing price is on file, or **No mark** — because a P&L computed on a stale price is a figure with a date attached, and hiding that date is how a screen lies quietly. In v4.0.0 a typed mark carried no date because its table had no reliable as-of column, so only dated marks could be flagged stale; v4.1.0 stores a typed mark one row per symbol per IST day, dated — the day you type it, or the as-of date you give a pasted list — see *New in v4.1.0* above. Filter, sort and group as you do everywhere else; `j` / `k` move, Enter expands a row, `/` filters. **This screen is not gated.** Positions, marks and P&L are your own record looking at itself, and the core journal is never held back. |
| **On the desk with Pro: R, risk at stop, portfolio heat** | The same rows also carry the R multiple and what the position loses **if the stop is hit** — in rupees, and as a share of the capital you recorded — and the desk adds that risk up into portfolio heat. A row with no stop is counted and named as excluded, never quietly folded into the total; with no capital on file, heat says it has no denominator instead of inventing one. Exposure by sector sits beside it, labelled as today's classification rather than a point-in-time one. |
| **Your own levels, drawn on the price** | Expanding a position opens its chart with your entry, your stop and your target drawn on it as bands, so the distance you are reading about is the distance you are looking at. Beside it: the stop computed four ways (the level you entered, structure, the ATR, a flat percentage) and a trailing rail — chandelier, a moving-average trail, an ATR ratchet, a percentage and the turtle exit — each printed with the parameters it used. Nothing here places an order or tells you to do anything; it states the arithmetic and its inputs. |
| **Sizing Lab — seven ways to size, each with its formula on screen** | A new screen (Risk → **Sizing Lab**) computes position size by fixed rupee amount, fixed fractional (% risk), the Turtle volatility unit, % volatility, Kelly and fractional Kelly, fixed ratio and equal weight — side by side, on the same trade, so the spread between the methods is visible instead of theoretical. The formula and every input are printed beside each number, brokerage and statutory charges come from your own rate card (a broker with no card on file is labelled "default schedule" so a fallback never reads as your own), and a chosen size can be stored as the Live Desk's risk settings — one set of risk inputs the desk computes with, held for the whole journal rather than on any one position — in one explicit step that shows old → new before it writes. |
| **Market Atlas — the market your book is sitting in** | A new screen (Positions → **Market Atlas**) computes breadth from the end-of-day bars **already on your machine**: advancing, declining and unchanged with their denominators; how much of the market is above its 20, 50 and 200-day averages, with a 90-session spark for each; new 52-week highs and lows; median volume expansion. Then the same window by sector and by cap band — bucketed by NSE's own index membership, not by a market cap Vyuha would have to guess at — and your own open equity names against the equal-weighted return of their sector cohort over a week and a month. A Coverage tab holds the ledger: what was excluded and why, the denominator behind every metric, and which symbols are stale. It adds no account, no upload and no new connection, and a copy without Pro sees the screen described rather than hidden — with em-dashes where the figures would be, because sample numbers on a screen about denominators would be the wrong way to sell it. |
| **The open-source notices travel with your copy** | `THIRD-PARTY-NOTICES.txt` now ships both inside the installed app and inside this ZIP: every open-source component Vyuha runs on, its licence and its copyright line, in one file you can keep. |
| **Upgrades in place** | A v3.9.1 journal opens straight into v4.0.0. **Four database upgrades** are applied on first launch, and before any of them the app writes a full copy of your database to `backups\pre-migrate-<timestamp>.sqlite` in your data folder. The installer runs the v3.9.1 uninstaller once first, and that one is the guarded uninstaller: ticking "Delete the application data" still erases the data folder, but only after your journal and licence key have been named and copied to `Documents\Vyuha-backup-<date>`, and Cancel leaves everything as it is. |

## New in v3.9.1

A patch release. Nothing you already do changes; four things get more honest or
harder to break.

| Upgrade | What it gives you |
|---|---|
| **How Vyuha describes itself** | The old slogan about running entirely on your own machine is retired as a sales line. Every technical guarantee behind it is unchanged — your licence is verified on your own machine with no server call, the 7-day trial needs no signup, the one check at launch is download-only, and your journal stays in one SQLite file on your PC — but they are now stated as facts about **Vyuha Desktop** rather than as a promise about the product, because a web platform is in development. The privacy statement keeps its four-kinds list of network requests word for word. |
| **The import screen refuses a file it should not read** | An upload over **32 MB** is declined with the limit named, on the file's own declared size, before it is parsed — a whole backup dropped on the import screen by mistake now gets a clear refusal instead of a long wait. The readability check reads the file's **magic bytes** first and refuses a file whose extension and content disagree. Nothing that imported before stops importing. |
| **The spreadsheet reader is on the patched line** | Vyuha now ships SheetJS 0.20.3, the maintained build that fixes CVE-2023-30533, committed into the repository itself so a build never depends on somebody else's server being up. |
| **A machine-bound licence key is refused at activation, not later** | If your key is bound to one computer, entering it on a second one is now declined the moment you activate it, with the reason — instead of appearing to work and failing afterwards. Keys issued with no machine binding activate exactly as before. |
| **Upgrades in place** | A v3.9.0 journal opens straight into v3.9.1, and there are **no database upgrades** in this release. The installer runs the v3.9.0 uninstaller once first, and that one is the guarded uninstaller: ticking "Delete the application data" still erases the data folder, but only after your journal and licence key have been named and copied to `Documents\Vyuha-backup-<date>`, and Cancel leaves everything as it is. |

## New in v3.9.0

| Upgrade | What it gives you |
|---|---|
| **Broker Truth — your broker's numbers beside yours** | A new screen (Import → Broker Truth) shows what your broker's own statement says, next to what your journal says, per segment, per financial year and per scrip — with the difference, and what accounts for it. Nothing is averaged, corrected or merged: the two sides stay two sides. Where they differ, the screen names the cause as a counted fact from your own book — how many sales have no purchase and what they sold for, the charges a file states nothing about, quantity still open against a scrip the broker calls realised, a product filed under a different segment. A gap with no knowable cause is shown with no cause rather than an invented one. A demat holding summary adds a quantities-only comparison: what the broker holds, what your book has open, and the difference. Lines are joined on ISIN first and on the symbol only when the file states no ISIN — and the screen says which was used, because a symbol join can be wrong. On "All accounts" you get one book per account, never one summed book: two brokers' statements added together is a figure no statement states. A separate table, "Charges the broker states", puts the broker's own fees beside your book's: a DP fee per financial year, a contract note's charges for one trading day, a ledger's charge tables. Each of those lines is one broker's statement against that broker's own trades — two brokers' fees are never added together — and a fee your book has no column for, or a year or a day that broker traded nothing in, is shown with no Vyuha side and no difference at all. It fills in when you import a Dhan Realised P&L, a Paytm Money Realized P&L, an Angel One P&L statement, a Dhan holding summary, a Dhan DP charges report, a Dhan contract note or an Angel One account statement — seven files, kept as the broker's stated figures. Those imports now say what they stored ("47 broker figures stored") instead of reporting themselves as an import of nothing. |
| **Seven more of your broker's files read natively** | Paytm Money Realized P&L, Dhan DP Charges, Dhan Demat Holding summary, the Dhan contract note (PDF), the Upstox ledger, the Angel One account statement and the Angel One P&L statement. None of them imports a trade — your book stays the tradebook or the transaction report — and each says so out loud rather than looking like an import that did nothing. The DP-charge, Upstox and Angel statements also post to Cash & Ledger. A contract note is the one file that states the **time of every fill**: those times, and the instrument type, are added to trades you already have, matched on symbol, date, side and quantity. It never creates a trade, because the transaction report already carries every execution. Dhan's MTF Report offers no download in any format, so there is no MTF file to import; those figures come from the reports that do exist. |
| **The Trades list is faster, and its order is now defined** | The table is served in pages of 500 straight from your database, with the filters and views applied there rather than in the browser: on a 25,000-trade book the screen went from about 2.0 seconds to about 1.1. Every count beside a view is still computed over your **whole** filtered book, never over the page you were sent. And rows imported in one batch used to have no defined order among themselves — they now appear in the order they were imported, newest first. Your totals do not move: tax by financial year is identical to the paisa, and every harvest lot keeps its long/short status. Switching accounts no longer briefly leaves the previous account's rows on screen. |
| **Sold before you bought, on the same day — named** | A same-day sell-then-buy round trip is now labelled as the covered short it was. A sale an existing holding could have delivered is not called a short, and a sale left open past the day stays what it was: a sale with no purchase. If a holding was bought on NSE and sold on BSE, the position says so in a note — it stays one holding, because the exchange is where the fill happened, not a second position. |
| **Search reaches further, and can stay open** | Your **ledger** and your **audit trail** are now searchable alongside trades, symbols, playbooks, instruments, sessions, challans, help and screens. A floating search assistant (**Ctrl + Shift + K**) stays open while you move around the app, so you can open a result, read it, and try the next one without retyping. Drag it anywhere; it remembers where you put it, and comes back on-screen if you reopen it on a smaller display. Ctrl+K's palette works exactly as before. |
| **Upgrades in place** | A v3.8.x journal opens straight into v3.9.0. The v3.9.0 installer runs the v3.8.0 uninstaller once first, and that one is the **guarded** uninstaller: ticking its "Delete the application data" checkbox still erases the whole data folder, but only after it has named your journal and your licence key and copied them to `Documents\Vyuha-backup-<date>`, and Cancel leaves everything exactly as it is. The "leave the box unticked" warning in the v3.8.0 notes below is therefore only for people coming from v3.7.1 or earlier, whose uninstaller has no backup step. On first launch three database upgrades are applied, and before any of them the app writes a full copy of your database to `backups\pre-migrate-<timestamp>.sqlite` in your data folder. |

## New in v3.8.0

| Upgrade | What it gives you |
|---|---|
| **Upgrading from v3.7.1 — read this first** | The v3.8.0 installer runs the **old v3.7.1 uninstaller once** before it installs, and that older uninstaller has no backup step. When its "Delete the application data" checkbox appears, **leave it UNTICKED** — ticking it erases the whole data folder: your journal, your licence key and your attachments. From v3.8.0 on, the uninstaller names your journal and licence, copies them to `Documents\Vyuha-backup-<date>` and asks before anything can be deleted. |
| **Paytm Money imports pair on ISIN** | Paytm switches a security's label from ticker to numeric code mid-window, and pairing on the label split one security into two books — a phantom open buy and a phantom "sale with no purchase". Fills now pair on ISIN regardless of label, and the file's own stamp duty and STT decide whether a same-day round trip was intraday or delivery. On a real 7,544-execution book: 804 → 793 positions and 72 → 38 unpriced sales — the 38 left are IPO allotments, which genuinely have no buy. The line saying an unpriced sale was "already counted in Net P&L" is gone; only its charges ever were. |
| **The import summary warns about shape** | If 10% or more of the positions in a file are sales with no purchase, or a security appeared under two labels, the summary says so — with the count — before you trust Net P&L. |
| **Remove a broker's imported rows** | On the Import screen: take every row a broker's imports created into Trash in one confirmed, audit-logged step, restorable as a set from **Backup & Restore → Deleted items**. Built so a mis-paired book can be re-imported clean instead of deleted by hand. |
| **Dhan connects without a fight** | Re-saving an enrolment no longer demands the Client ID again (the stored one is kept on your machine); an expired token is re-minted and retried once; an enrolment that cannot be read is named as such; every connection shows its mode — "PIN + TOTP · mints its own token" or "pasted token · expires …" — with a one-time note when a pasted token expires; and in All-accounts view, "Save connection" names the account it will write to. |
| **More broker files, and one silent-empty fix** | Dhan's Global Transaction Report was reading the 2026 date format as nothing at all — it imported zero rows while reporting a confident match; fixed, and an empty result on a recognised file now warns. New: Dhan Realised P&L (`.xls`), Dhan P&L (`.xlsx`), Dhan Ledger and Dividend payout on the Cash & Ledger screen, and Angel One's `Trades_History` tradebook with its per-row charges. Zerodha files must now look like Zerodha before they are claimed as such. |
| **Search — Ctrl+K** | One box over your trades (notes, tags, symbols — mid-word hits included), symbols, playbooks, instruments, sessions, challans, help and screens, with category chips. Screens your plan does not include are shown with a lock and one line on what unlocks them, never hidden; your own trades are never locked. A "previous search" and a "back to where I was" control. |
| **Links to the Trades screen keep their filters** | A `/trades?…` link now stays in the address bar, so a filtered view can be bookmarked, shared with yourself and returned to with the browser's Back. |
| **A pre-open session band** | Fills between 09:00 and 09:15 are their own session in Arjun's Eye instead of being filed under the opening drive. The session review states how many trades carry no time rather than guessing. |
| **Richer symbols, and a sector map that says how sure it is** | The bundled symbol list grows to 5,691 securities (NSE, NSE Emerge, BSE) with company name, board, BSE code and series, so a BSE code or an SME name resolves on its own. A four-level NSE sector taxonomy for 2,229 securities sits behind the risk cockpit's sector concentration with a confidence tier. Sector analytics shipped in v4.0.0 (the Market Atlas). |
| **Every date is IST** | Screens that computed "today" in UTC now agree with your clock. No figure on a real book moved. |

**Not in this release (planned for v3.9):** a parser for Paytm's P&L statement; Dhan DP charges,
holdings, Upstox and Angel One ledgers, the Angel One P&L statement; a broker-vs-Vyuha
reconciliation screen; Dhan MTF Report and Contract Note; and a faster Trades screen on very large
books. Nothing new leaves your machine — the privacy note is unchanged.

## New in v3.7.1

| Upgrade | What it gives you |
|---|---|
| **The Trade Review Desk** | A new **Review** screen (Pro/lifetime, after the 7-day trial) that answers "which trades have I not read back yet, and how did I actually trade this week?". A queue of every closed trade carrying no review stamp — windowed, and always saying "showing N of M" rather than presenting a slice as the whole. Each row opens the same journal dialog the Trades screen uses; saving stamps the trade, and a trade with nothing to add can be stamped directly and reopened later. **The queue does not start from zero on upgrade:** closed trades you have already journalled — carrying a note, an exit trigger or mistake tags — are stamped as reviewed the first time this version opens your database, dated by the last time that row was touched rather than by today. So a journalled book opens with a non-zero "Reviewed n of m" and a shorter queue, instead of hundreds of rows of work you had already done; a trade nobody annotated stays in the queue, which is the point. |
| **A Sunday ritual that closes one week** | Complete an ISO week with a note: what closed, what it netted and cost, the widest expectancy gaps by mistake tag, best and worst by R, and why positions were closed. Completing a week stores the score that was on screen at that moment beside the score recomputed today. It is in-app only — the ritual sends no reminder, by Telegram or anything else. |
| **A discipline score you can check line by line — and your numbers will move** | The weekly discipline score is now the **Process Score**: five equal-weight components — planned (SL or target recorded) · risk-cap (loss within its own risk) · daily-stop (day net within your stop) · rules-followed (a playbook, and no rule broken) · reviewed — each printed as **"n of m · pct"** with its own coverage, so the arithmetic sits beside the number. Two deliberate changes move figures on upgrade: **(1)** a week with fewer than **10 closed trades no longer scores** — it shows "—", says what was short, and is **excluded from averages** instead of entering them as a zero. On a representative five-week fixture the honest average is **80 where v3.6 printed 32**, because three un-scoreable weeks were being averaged in as zeros; averages now state their coverage ("across 7 scoring weeks of 12"). **(2)** a per-trade cap or daily stop **you never configured** is no longer substituted with ₹9,500 / ₹25,000 — those components refuse rather than judge your losses against a limit you never set. |
| **First-run setup, in four skippable steps** | A fresh install now opens a wizard: account and optional starting capital → get your trades in → optional Telegram → done. **Capital stays optional** — skip it and every report that needs a base still shows "—" and points you at Settings rather than inventing one. "Run setup again" lives in Settings. If you already have a book, you will never see it. |
| **Advance tax measured against dated challans** | Record what you actually paid — date, amount, and optionally the BSR code and challan serial — on the Advance Tax report. Each instalment is then judged against what had been paid **by its own due date**, replacing a single cumulative figure that treated a March payment as though it had been available in June. The safe harbour is decided by date, and anything paid after 31 March is named **self-assessment tax, not advance tax**. The ITR pack gains a **"Taxes paid (advance tax)"** table and export in the return's own Schedule IT shape — blank, never 0, where it cannot derive a value. **Record no challans and no computed figure changes.** |
| **Capital now resolves per account on eight more screens** | Both trackers, the risk cockpit, the monthly report, the target tracker, cash openings, the pre-trade concentration limit and the dashboard's total-capital tile. This is not only a multi-account fix: **it corrects single-account books too.** Compounding realised P&L writes the account's own row, so those eight screens had been reading the pre-compound figure while Settings and the performance page showed the compounded one. |
| **Lenses opens in about half the time** | 1718/1557 ms → **920/901 ms** on a seeded 25,000-trade book, with 94% less data crossing the wire. **Not one figure on the page moved** — every group, total and rate is still computed over your whole book. |
| **A failed Telegram digest is remembered** | The note that a digest could not be sent is now durable and visible from **every** screen rather than only the dashboard, quotes the job's own reason, and clears on the next successful send. It also carries an opt-in button that asks *this device's* system for a notification. That is a request, not a promise: a system notification has not been proven on a built installer, so the note itself stays the record either way. |
| **A week-start fix** | The week bucketer emitted the **Sunday** rather than the Monday in any timezone east of UTC — which is every Indian user. Weekly rows may re-label by one day on upgrade; the trades inside each week are unchanged. |

## New in v3.6.0

| Upgrade | What it gives you |
|---|---|
| **A sidebar arranged around how you work — and yours to change** | Screens now live in nine groups (Import, Tax and Back Office are new), each showing its most-used screens with the rest one click behind "N more…". Choose which screens stay visible per group — by drag or by checkbox — reorder anything, and Reset brings the default back. The screen you are on is never hidden from you. |
| **Expected-capital goals** | Set a ₹ or % target per capital bucket, with an optional date. Progress, gap and your trailing run-rate are measured from your own realised record — never a projection — and a % goal with no capital on file shows "—" and points you at Settings rather than inventing a base. |
| **Dhan connects once, with PIN + TOTP** | Instead of pasting a new access token every day, Dhan can now store your client ID, PIN and TOTP secret (encrypted, on your machine) and mint the day's token itself — the sign-in call goes only to Dhan's own endpoint. Storing these makes Vyuha a second factor for your Dhan account, and the consent screen says so before you agree. The paste-a-token path remains. |
| **Zerodha's official session exchange** | Log in via Zerodha's own page once a day, paste the request token, and Vyuha completes Kite's documented session exchange itself — no more manufacturing an access token by hand. |
| **Auto-pull on launch — opt-in** | Once a day, at launch, Vyuha can pull your saved broker connections for you. Off by default; anything the manual flow would stop and ask about still stops and asks, and nothing is ever committed silently. |
| **Telegram end-of-day digest — opt-in, and honest about what it is** | Your day's own recorded numbers, sent to a Telegram bot you create yourself. This digest — and, if you turn them on (Pro), the stop/target alerts sent during market hours through the same bot — are the only features that upload anything, so they sit behind a disclosure that says plainly the content transits Telegram's servers — off by default, with a test-alert button so you know it works before the market close does. |
| **Brought-forward losses, finally enterable** | Losses from years before your journal starts can now be recorded per year and head, and the tax timeline, ITR pack and loss ledger honour them — including the year each vintage expires. |

## New in v3.5.1

| Upgrade | What it gives you |
|---|---|
| **Zerodha's tax P&L imports natively — with the broker's own charges** | The `taxpnl-…` workbook Console produces (the one with entry AND exit timestamps and every charge per trade) used to fall to the manual column mapper. It now imports directly, and reconciles against Zerodha's own summary: realised profit matched **exactly** on two real financial years, charges to the paisa on one and within Zerodha's own ₹187 exits-only gap on the other. Per-trade charges are stored as the broker's stated figures — Vyuha does not out-argue a broker about money it actually levied. F&O contract names (NIFTY2540323750CE) now classify as options with strike, type and weekly expiry read from the symbol. |
| **Vyuha Intelligence — a second brain that never invents a number** | A deterministic insight engine now runs behind Arjun's Eye and the Lenses popups. Every insight is descriptive (it tells you what your record shows, never what to do), refuses to exist below its sample floor ("below ~20 trades this would be noise"), and carries its coverage with the claim ("SL recorded on 12 of 40 losers"). It runs entirely offline and computes nothing an LLM could hallucinate — that is the design, not a limitation. |
| **Arjun's Eye becomes the five-tab Trade Craft cockpit** | **Winners vs losers** answers the question that decides careers — do you win big and lose small? — with your win-rate × payoff position plotted against the breakeven curve, and your R-multiples split honestly into stop-derived vs default-cap series. **Stop-losses** classifies every losing exit against the stop you recorded (held / slipped past / exited early, with slippage in ₹ and R). **Trailing stops** compares TSL trades against the rest and mines your edit history for stops that were moved after entry. **Exits** shows your exit-time clock, holding times and order fragmentation. Each tab states what it needs when your book hasn't recorded it — the tabs sharpen as you tag. |
| **Turnover, both ways — because your broker's report disagrees with the guidance** | Zerodha's tax report computes F&O turnover as differences only; the current ICAI guidance adds option premium. On a real book the two differed **6.5–8.7×** — enough to land on opposite sides of the ₹10 Cr audit line. The ITR Pack now shows both figures, labelled, with an audit read on each and a warning when they disagree: that table is exactly what to put in front of your CA. |
| **Tax tools you can steer** | The Harvest page gains a what-if simulator — tick lots (nothing is ever pre-selected, and nothing is ranked) and watch tax saved, offsets and carry-forward recompute. A carry-forward **loss ledger** shows every surviving loss vintage with the year it expires. Advance tax gains the s.425(4) relief inputs, a presumptive-scheme toggle, remembered inputs, and a one-line link from harvestable losses to your next instalment. |
| **Every card explains itself** | Click any KPI on Performance or Scaling for what the ratio means, its formula, how it is commonly read (stated as a heuristic, not a law), and its honest caveats — including which of the two max-drawdown conventions each figure uses and why "Expectancy" here is rupees per trade, not R. |
| **The session plan does the typing for you** | Import a watchlist from a txt, CSV, Excel or PDF file (PDF candidates always ask for confirmation). Symbols are resolved through your aliases and ISINs — which also fixed a quiet bug where an aliased symbol was scored as "traded outside the watchlist". Each planned symbol shows your own history with it: trades, net, win rate, last traded, and whether your book has an expiry coming. |
| **No screen computes on money you never told it about** | On a fresh install, nine surfaces used to assume ₹17 lakh of capital and compute returns, risk heat and utilisation on it. Every one of them now says "—  · set your capital in Settings" instead, risk shows "unrated" rather than a made-up grade, and pre-trade limit checks report "not evaluated" rather than silently passing. A permanent test fails the build if a made-up capital figure ever returns. |
| **Exit triggers can finally be recorded** | Both the trade editor and the journal drawer now ask *what got you out* — a curated list or your own words — feeding the Exits analytics that were waiting for the data. |
| **Honest labels, small but real** | "Extra STT if held" is now "STT on physical settlement" (the old figure mixed a futures delta with options absolutes); the Console P&L import says up front that its rows carry no dates; trackers show "most recent 60 of N" instead of presenting a slice as the count; scaling verdicts stopped crediting every ladder one brokerage of phantom improvement. |

## New in v3.4.0

| Upgrade | What it gives you |
|---|---|
| **Five slow screens now open in about a second** | On a 25,000-trade book: Option Strategies ~6.0s → ~1.0s, Options Seller Journal ~5.8s → ~1.1s, the Equity tracker ~3.2s → ~0.9s, Portfolio Risk ~2.5s → ~1.3s, Lenses ~2.1s → ~1.3s. **No number on any of those screens changed** — every total and rate is still worked out over your whole book. Vyuha simply stopped drawing thousands of rows you were never looking at. |
| **When a list is shortened, it tells you** | Long tables now show a window with a "Showing 150 of 3,460 — show 150 more" button, and the capped panels on Portfolio Risk say "Showing the first 100 of N, most urgent first". A shortened list that looks complete is worse than a slow one, so Vyuha will not do that quietly. |
| **Payoff diagrams draw as you scroll to them** | Option Strategies was drawing every payoff chart at once — 626 of them on a large book — for a page that shows about two at a time. |
| **The Trades table is deliberately unchanged** | It is the one screen still slower than we would like on a very large book. Fixing it means changing the order trades come back in, which can shift a tax total by a paisa and change which rows appear first. That is not something to slip into a speed change, so it gets its own release and its own before-and-after check. |
| **Update signatures are checked against the actual file** | The release check used to confirm a signature came from the right key. It now also confirms the signature matches the installer bytes you actually download — the exact failure that once shipped an update no installed copy would accept. |

## New in v3.3.0

| Upgrade | What it gives you |
|---|---|
| **India's income-tax law changed, and Vyuha changed with it** | The Income-tax Act, 1961 was repealed and the Income-tax Act, 2025 came into force on 1 April 2026. Almost every section number you have seen on a tax report — 111A, 112A, 44AB, 234C — belongs to the old Act. Vyuha now cites the Act that governed **each year**: a 2024-25 pack still says S.111A, and a 2026-27 pack says s.196, with the governing Act named on the report. Your figures do not move; the law they point at is finally right. |
| **A turnover figure that had been wrong for three years** | The tax-audit turnover for F&O must include the premium you received on options you sold. That rule was removed from the ICAI guidance in 2022 and **put back in 2023** — and the older answer is still what most of the internet tells you. Vyuha was using the older one, and it is the number that decides whether you are told an audit applies. If you sell options, your turnover figure may now be substantially larger, and it is the correct one. Vyuha also shows which guidance it followed, because this is professional guidance rather than statute. |
| **The Tax Summary and the ITR Pack now agree** | They were computing turnover two different ways, so the same year could show two different figures on two screens. One calculation now feeds both. |
| **Advance tax stops charging interest the law does not** | If you paid at least 12% by 15 June, or 36% by 15 September, no deferment interest arises at all — even though the instalment asks for more. Vyuha now applies that, shows the shortfall anyway (you still owe it), and marks the row "short · no interest" so it does not look like a mistake. There is no such tolerance for December or March, and it says so. |
| **What you realised each month, by head** | Split the way your return splits it. It is deliberately not called a monthly tax bill: set-off, the long-term exemption and the slab rates are all worked out for the whole year, so no single month has a tax figure of its own. |
| **Months as units of work** | The monthly grid could only ever show one percentage per box. Now you also get trades, win rate, net, charges, cost drag and your best and worst trade of each month — with a month-on-month column that stays blank when you did not trade the month before, rather than inventing a trend. |
| **Three things your own trades can prove about your tax** | Which losses can meet gains **this** year instead of only future business income; how much of your STT was deductible because it sat on an intraday or F&O leg and how much was simply lost on a delivery leg; and how many days each open holding has before it turns long-term. Vyuha will not tell you which share to sell, will not estimate what you owe, and will never tell you to wait a number of days before buying back — India has no wash-sale rule, and any tool that gives you a waiting period is inventing one. |

## New in v3.2.0

| Upgrade | What it gives you |
|---|---|
| **Charges priced at the rate that applied on the day** | Statutory rates change. STT on futures and options was raised on 1 April 2026, and until now Vyuha priced your whole history at today's rate. It now keeps a dated history per rate and prices each trade at the one that actually applied to it. Your existing numbers do not move on upgrade — and if no rate is on file for a date, Vyuha says so instead of quietly using a nearby one. |
| **Every win rate now comes with a confidence interval** | A 68% win rate on 15 trades sounds convincing; its real range is about 42%–86%. Vyuha now shows that range, and when a setup is not yet distinguishable from your own overall rate it says so. Nothing is hidden — it is your record — but you will no longer be pointed at an edge that is really a coin toss. |
| **Segment depth: the five books inside your book** | Equity Intraday, Delivery, MTF, Options (Index) and Options (Stock) are five different businesses with different taxes, different holding costs and different settlement. Seeing them apart tells you which one is paying for the others — something a single overall number cannot. |
| **The exit half of the journal** | Which market session you exit in, how long you actually hold a position, how many orders it took to build, and **why** you closed it — crossed with how much of the available move that exit caught. |
| **Stops that moved after entry** | Your journal keeps the final stop, so a trade whose stop was widened three times used to look the same as one you left alone. Now you can see the difference it made. |

## New in v3.1.1

| Upgrade | What it gives you |
|---|---|
| **Your import now shows its working** | A broker tradebook lists every execution; Vyuha groups them into positions, which is what you actually traded. It now says both numbers — *"7,544 executions → 804 positions (82 open, 72 opening sells without buy history)"* — on the preview, on the result after importing, and in the Recent imports table. Previously only the position count appeared, which looked like rows had gone missing when nothing had. |
| **Blank P&L cells now explain themselves** | If you sold shares you bought before the file's start date, the file contains no purchase price for them — so Vyuha shows "—" instead of inventing a number. The import result now tells you how many rows this affects and that setting the buy price on them fills in the P&L. |
| **Fixed: a false "please report this file" warning** | Large, entirely correct imports could show a scary pairing warning caused by fractions of a paisa of rounding across thousands of rows. The check now allows for that rounding while still catching a genuinely mis-paired trade. |
| **SME and BSE-only stocks now show their real names** | Some brokers (Paytm Money in particular) list stocks by numeric code rather than ticker. Vyuha now bundles the full list of listed equities from NSE, NSE Emerge and BSE — **5,671 securities** — so those codes turn into names you recognise, including SME stocks that previously stayed as numbers. Instruments you upload yourself still take priority. |

## New in v3.1.0

| Upgrade | What it gives you |
|---|---|
| **Delete an account — or merge it into another** | Every account in Settings now has a Delete button. You choose what happens: delete everything the account owns, or **merge its trades into another account** you pick — and, separately, whether its broker connections are deleted or moved along with a merge. Before anything happens, a preview computed from your actual data shows exactly how many trades, ledger entries, IPOs, imports, sessions and capital records are affected, plus any trades the merge target already has (those are skipped and counted, never silently dropped). Nothing is armed until you type the account's name back. |
| **Deleted accounts are recoverable — with one honest exception** | Deletion takes a snapshot first, so the account and its trades, ledger, IPOs, import history, sessions and capital history can all be brought back from **Backup & Restore → Deleted items** — restoring recreates the account itself. The exception, stated in the dialog before you confirm: broker API credentials are never written to snapshots, so a deleted connection must be re-entered. |
| **Merges keep your books honest** | Every trade keeps its legs, attachments and ledger links, and the capital-compounding marker moves with arithmetic that can never count the same realised P&L twice. |
| **Import Help cards are now full guides** | Each broker card in Import Help opens as a pop-up guide with bigger text and step-by-step OpenAlgo setup for that broker — Dhan and Upstox verified against live instances; Groww, Paytm Money, Kotak, Angel One and Zerodha documented. Your client package now includes two new files: **OPENALGO_SETUP_GUIDE.html** and **OPENALGO_SETUP_GUIDE.docx** — a complete multi-broker OpenAlgo manual covering install, running one instance per broker, the daily login, each broker's settings, and troubleshooting from real testing. |

## New in v3.0.0

| Upgrade | What it gives you |
|---|---|
| **Every account's connections, visible from All accounts** | The Import view in "All accounts" now lists every connected broker API and every OpenAlgo instance, each labelled with the account it belongs to — previously only the first account's connections showed. Saving a new connection asks which account it is for (the same picker file imports use), and **Pull & commit always books into that connection's own account**, so a pull can never land trades in the wrong book. |
| **Import Help — a new sidebar tab that answers "which file do I download?"** | One card per broker: which of its exports Vyuha imports, where to find each on the broker's own site (locations noted as of Aug 2026), and the full setup path for each live connection — Kite's daily token, Dhan's 24-hour token, Angel One's TOTP secret, Upstox's Analytics token and static-IP step — plus cards for OpenAlgo and the column mapper. No more hunting through broker menus or asking us which export to use. |
| **Big journals got much faster** | Measured on a 25,000-trade book: Cash & Ledger opens in under a second (it used to take ~27 s), corporate actions and the dashboard are quicker, and every screen now shows a loading skeleton immediately instead of a blank pause. A handful of the heaviest screens on books that size are next in line for the same treatment. |

## New in v2.99.104

| Upgrade | What it gives you |
|---|---|
| **Upstox connects natively — with a token that lasts a year** | The fourth live broker connection, and the easiest of them all: paste Upstox's **Analytics token** once (account.upstox.com → Apps → Analytics) and it works for a year. It is read-only by design — it cannot place orders, even in principle. One extra one-time step: register your current IPv4 address under Apps → Static IPs; Upstox answers only from that address, and the connection screen explains this. |
| **Your Upstox F&O books correctly from day one** | Options import as the contracts they are — strike, expiry, exchange — verified against a live trade book on 2026-08-28, with MTF recognised as MTF. |
| **A pull that adds nothing now tells you clearly** | If every trade in a pull is already in your journal, Vyuha shows exactly which trades matched and confirms the journal is unchanged — instead of a one-line note that was easy to miss. |

## New in v2.99.103

| Upgrade | What it gives you |
|---|---|
| **Angel One API pulls now book your F&O correctly** | Options and futures pulled through the Angel One connection used to be filed as equity — wrong charges, wrong segment, invisible to the options analytics. They now import as the contracts they are, named from the facts Angel One itself states. Verified against a real contract note: every trade, price and fill time matched the broker's own annexure. |
| **Angel One MTF trades are recognised as MTF** | A margin-funded trade pulled through the API now carries the MTF product, so MTF interest tracking sees it. |
| **Symbols line up across sources** | `HFCL-EQ` from the Angel One API and `HFCL` from any file are now the same symbol in your journal. |

## New in v2.99.102

| Upgrade | What it gives you |
|---|---|
| **Dhan API pulls now book your F&O correctly** | Options and futures pulled through the Dhan connection used to be filed as equity — wrong charges, wrong segment, invisible to the options analytics. They now import as the contracts they are, with strike, expiry and option type read from what Dhan itself states. Verified against a real contract note: every contract matched to the 4th decimal and STT to the paisa. |
| **Open positions arrive already valued** | A Dhan pull now carries the broker's own current price for each open position, so unrealised P&L shows immediately — no more "no current price" prompts for freshly pulled positions. And wherever a holding still needs a price, you can now type it right there in the panel. |
| **You cannot double-import a day by accident** | If a pull looks like trades already in your journal (for example, the same day imported earlier from a file), Vyuha now stops before committing and shows you exactly which rows collide — nothing is committed until you explicitly say so. The same contract traded at two different brokers still imports as two trades, as it should. |
| **Portfolio Risk shows rupees, not just percentages** | Open P&L and each position's running impact now display the ₹ figure beside the %. |

## New in v2.99.101

- **Booking an exit on a fully closed staged position now explains itself.** Previously the
  quantity shortcuts appeared to do nothing and the browser blocked every quantity with
  "Value must be 0." — with no hint why. The dialog now tells you the position is fully closed
  and what to do instead: **Add entry** to re-open it, or remove the exit leg that was booked
  wrongly and book the exit that actually happened.

## New in v2.99.100

| Upgrade | What it gives you |
|---|---|
| **Imports stay fast however much history you have** | The engine that turns your broker's fills into the trades you actually made was doing far more work than it needed to once one symbol carried a lot of history — the cost grew with the *square* of the open positions, so a book you had traded for months got slower and slower to import. It is now proportional, and the difference is not small: a 50,000-fill book on a single symbol went from **775 ms to 63 ms**. If you trade one instrument heavily, this is the release you want. |
| **Nothing about your trades changed** | This was purely about speed. The same fills pair into the same positions, with the same dates, quantities and P&L — verified against your broker's own statement, not only against our own tests. |

## New in v2.99.99

| Upgrade | What it gives you |
|---|---|
| **Angel One's live pull works again** | If your Angel One API pull said the saved credentials could not be read, it now works. Angel One is the only broker that never asks you for an access token — it mints the day's login code from your TOTP secret — and the check guarding the pull was demanding that token anyway, so it refused before ever reaching Angel One. It had been doing that on every version from **v2.99.80** up to and including v2.99.98. Nothing about your saved credentials was wrong and nothing needs re-entering: install this build and press **Pull** again. |
| **Zerodha, Dhan and file imports were never affected** | This was only ever the Angel One live-pull path. Every file import, every other broker and every report behaved exactly as documented throughout. |
| **In-app text that had drifted now matches the app** | The Help Desk said eight brokers are auto-detected (six have parsers) and that MTF is never read from a file — Angel One's tax P&L states MTF quantity outright, and Vyuha believes it rather than guessing. The Dashboard's empty state said five brokers. The column mapper still described plain FIFO after the pairing engine moved to same-day-netting-first. All four now say what actually happens. |

## New in v2.99.98

| Upgrade | What it gives you |
|---|---|
| **Zerodha and Paytm Money tradebooks import as the trades you actually made** | Each fill is now paired **per scrip and day**: a buy and a sell on the same day net into one intraday trade first, and the rest match oldest-first (FIFO). A three-month tradebook no longer collapses into one row per symbol, and every position carries its real entry and exit dates. Shares you sold that were bought *before* the export window appear as **opening sells** with the P&L left blank until you supply the purchase price — never booked as a 100% gain. The import summary says "N fills → M positions". |
| **Zerodha fill times** | Entry and exit times are read from the tradebook's *Order Execution Time*, so the time-of-day views fill in for Zerodha imports. |
| **Paytm Money: product, charges and symbols from the broker's own numbers** | Paytm's tradebook says `EQ` for everything, so delivery vs intraday is derived from the STT and stamp duty Paytm itself levied each day; its six stated charge components travel with every trade; and the numeric scrip code Paytm exports is resolved to the ticker through the ISIN (your Instruments list — upload NSE's `EQUITY_L.csv` / SME list — or the bundled NSE index list). When nothing resolves, the code is kept and the row says so. Verified against a real 414-execution export and Paytm's own realised-P&L statement: 47 of 52 scrips agree to within ₹25. |
| **Upstox trade report and realised P&L are recognised** | By the legal name in the first cell of the report, header on the 11th / 22nd row. Trade time, buy/sell dates, Total PL and the Speculation/Short Term/Long Term split are mapped. The sample had no trade rows, so value handling is unverified until one does — the import says so. |
| **Same-day-first pairing everywhere** | The Dhan transaction report, Groww order history and the column mapper use the same pairing engine, so they inherit the same-day netting rule. |

## New in v2.99.97

| Upgrade | What it gives you |
|---|---|
| **Tint intensity — how much of the skin's colour the screen wears** | Settings → Appearance has a **Tint intensity** slider (0–100, default 50) with **Subtle / Balanced / Vivid** presets and −/+ buttons that step by 10. It tints the canvas, sidebar, cards, borders and header band toward the skin's hue. Every skin keeps its text readable at any setting, including 100 — the curves were tuned so no combination drops below the contrast the app has always held. |
| **Panel style — Flat, Soft, Luxe or Glow** | Choose how cards sit on the page: no shadow, a soft lift, the default Luxe depth, or a coloured glow in the skin's hue. (Terminal + Glow deliberately falls back to a flat shadow — a glow on a monochrome skin just smears.) |
| **Build your own skin** | A ninth skin, **Custom**: seven colours (accent, analytics, money, sidebar, cards, borders, canvas), each for dark and light. Pick **Start from <skin>** to seed it from any built-in skin, then change what you like. Every colour shows a small readability badge — it warns, it never blocks. Your custom colours are saved with the form, and only while Custom is the selected skin. |
| **Wallpaper** | Put a PNG, JPEG or WebP (up to 12 MB) behind the app, with an opacity slider and a theme-aware scrim so text stays readable on both themes. It never prints. The image lives in your data folder **outside backups** — the Backup screen says so — so re-add it on a new machine. |
| **The Buy buttons answer inside the desktop app** | Every "Get Pro / Get Lifetime" button now opens a small dialog with the WhatsApp number **+91 73936 73714**, the pre-filled message, **Copy number** / **Copy message** buttons, an *Open WhatsApp* link (for when you are in a browser) and the offline note. Previously the desktop app swallowed the click silently. Settings → License plan pills open the plan card in a popup. |
| **Reinstalling over a running copy no longer errors** | Upgrading from v2.99.96 could show "Error opening file for writing … node.exe" if the app's server was still running from an earlier crash or in-app update. Clicking *Ignore* was always harmless (the file was identical), but from v2.99.97 the installer and the app stop that server first — and only *ours*, never any other Node process on your PC. |

## New in v2.99.96

| Upgrade | What it gives you |
|---|---|
| **The Trades table shows what you actually put in** | New **Qty** and **Invested** columns. On an MTF row, Invested shows **your own contribution %** and the **broker-funded amount** beside it; when the funding has not been resolved yet it says so ("funding not yet resolved") rather than guessing. **Entry price** and **Exit price** replace the old Buy value / Sell value columns — an open trade shows "—" for the side that has not happened yet, never ₹0. |
| **The Options Seller Journal explains its numbers** | Every KPI card now opens a breakdown, the same way the Dashboard cards do, and there is an outcome-mix bar (expired worthless / squared off / assigned / rolled / unclassified) plus section headers so the page reads top to bottom. |
| **Eight skins, and each one tints the whole screen** | Settings → Appearance now offers **Luxe, Terminal, Tape, Sapphire, Aurora, Lime, Rose, Ember**. Ice and Royal are retired — they were only telling by their buttons — and a saved Ice or Royal choice becomes Sapphire automatically. Every coloured skin now tints the canvas, cards and borders subtly in its own hue instead of only recolouring the accents. |
| **No more background terminal window** | The desktop app used to open a second, blank console window behind the main one. It no longer does. Its server log now goes to `%APPDATA%\in.vyuha.tradejournal\logs\sidecar.log` — that is the file to send if you are ever asked for a log. |
| **Faster on big books** | Lens grouping no longer slows down disproportionately as the journal grows; the backup page counts rows without reading them; an encrypted restore derives its key once instead of twice; and the licence check no longer writes to the database on every Pro screen you open. |

## New in v2.99.95

| Upgrade | What it gives you |
|---|---|
| **Launch pricing, shown honestly** | The list prices are **₹13,000/yr** (Pro — Annual) and **₹35,999** (Journal — Lifetime). Until the launch offer ends you pay **₹7,999/yr (38% off)** or **₹29,999 (16% off)** — the struck-out figures are the real prices these become, not decoration, and the savings percentages are computed from the numbers and floored, never rounded up (lifetime's true 16.67% displays as 16, not 17). Lifetime is now the recommended plan. (historical price) |
| **How Vyuha compares, on the pricing page** | A factual table of seven other trade journals — pricing, where your data lives, Indian broker support, statutory charges — every cell read from public pages on 2026-08-15, with "not stated" wherever a claim could not be verified. |
| **Lifetime carries the roadmap** | Lifetime includes every future upgrade at no extra cost — exciting, useful features are on the roadmap. |
| **This deck caught up with the product** | The getting-started deck now names all six brokers, the column mapper and the three broker-API pulls, lists the full Pro screen set (Lenses included), and carries the SmartScreen note next to the install steps. |
| **The refreshed mark, everywhere** | The landing page, brochure and this deck now carry the current Vyuha mark — the older flat tile is retired. |
| **Windows-only, said plainly** | This package sells and supports the Windows desktop app. *(True of that release; since 19 November 2026 Vyuha is sold for Windows and macOS under the same licence.)* |
| **The refund policy states its edges** | A closing note now says refunds beyond the two named exceptions are at the owner's discretion, and that verified tampering or replication of Vyuha forfeits them. |

## New in v2.99.94

| Upgrade | What it gives you |
|---|---|
| **Your annual licence warns you before it lapses** | There was no warning at all — the key worked, and then one morning the Pro screens were locked. From 30 days out you now get a dated countdown and a renew link on every Pro screen, with nothing withheld while it counts down. If you do let it lapse, your journal is untouched: trades, imports, backups and exports keep working exactly as on a free copy. |
| **Your paperwork is in the download** | A refund policy, terms of use and a privacy statement now ship alongside the installer, so the copy you hold matches the version you bought. |
| **Straight answers about PDF and tax** | Opening a broker PDF extracts its text for you to enter by hand — it never imported trades, and we no longer list it as though it did. No GST is charged on these sales, so the "inclusive of taxes" line is gone. |
| **A download link, not an email attachment** | The installer is around 35 MB, which is too large to email. You get a private link — which is what was always actually sent. |

## New in v2.99.93

> **Take a fresh backup after updating.** One of the fixes below repairs what
> goes *into* a backup, so it can only protect files saved from this version on.

| Upgrade | What it gives you |
|---|---|
| **Your screenshot thumbnails survive a restore** | Thumbnails were saved beside each screenshot without a record of their own, so a backup never captured them — and restoring rebuilt the folder and removed them. Screenshots came back; every preview came back blank. This also happened during the automatic backup Vyuha takes before a database upgrade, so it could occur without you restoring anything deliberately. |
| **Deleting a large account works** | "Delete everything in this account" failed outright above roughly 32,000 trades — the database refuses that many values in one statement. It now deletes in batches, and a 2,000-trade delete does a fraction of the database work it used to. |
| **A staged position can't be left half-updated** | Rebuilding a tranche ladder wrote each tranche and then the headline figures separately. An interruption between them left the two disagreeing, with nothing on screen to show for it. It is now a single all-or-nothing write. |
| **Import preview stops looking like it hung** | On a 25,000-trade book, previewing a 5,000-row import took about 8 seconds with the app frozen throughout. Now roughly 20 ms. |
| **Data Quality opens instantly again** | If your traded symbols had no price marks — an F&O book against equity-only bhavcopy data — the page took about 10 seconds every time. Now under a third of a second. Prices written with different capitalisation are also no longer treated as different symbols, which could report a fresh price as stale. |

## New in v2.99.91

| Upgrade | What it gives you |
|---|---|
| **Straight talk about the one network call** | Vyuha has always asked GitHub at launch whether a newer signed release exists. Some of our own wording implied that was optional — it is not, so we fixed the wording rather than the app. It is download-only, sends nothing about you or your trades, skips silently when you are offline, and is the only thing Vyuha contacts unless *you* switch on the bhavcopy download or connect a broker. |
| **A licence problem now warns you first** | If a licence ever has to be withdrawn — a refund, a chargeback, a key posted publicly — the Pro screens show a dated countdown for a grace period *before* anything stops, with a message explaining why. You will never find a screen simply dead. |
| **A locked screen now tells you why** | If a Pro screen is ever locked, it now shows the actual reason — a key registered to a different computer, a licence this machine cannot read, or a message from us — instead of always saying "your annual license has expired". Fewer support round-trips to find out what happened. |
| **Your journal is never the hostage** | Whatever happens to a licence, your trades, imports, backups and exports keep working exactly as they do on a free copy. That has always been the rule and it does not change here. |

## New in v2.99.90

| Upgrade | What it gives you |
|---|---|
| **Angel One connects itself** | Angel One joins Zerodha and Dhan for live API pulls (Import → Connect broker) — and unlike the other two, nothing expires on you. Enter the SmartAPI key, client code, PIN and your TOTP *secret* once; each pull mints the day's login code itself. One click after market close brings in the day's fills through the same preview → charges → de-duplication pipeline as a file import. SmartAPI is free. |
| **The connection cannot trade** | The Angel One integration can log in and read your trade book — nothing else. There is no order, transfer or modification capability in it at all, and the test suite pins that. |
| **Mistakes are caught when you make them** | Pasting the 6-digit authenticator code where the TOTP *secret* belongs is refused at save with an explanation — not discovered tomorrow as a cryptic login failure. |

## New in v2.99.80

| Upgrade | What it gives you |
|---|---|
| **Your secrets are encrypted at rest** | Your licence key and any broker API credentials are now stored encrypted, with a key bound to this machine and your Windows user profile. The database file alone — copied, synced, or shared — carries nothing usable. |
| **Backups carry no credentials** | A backup file holds your journal, never your keys: broker credentials and the licence are left out, and a restored journal simply asks you to re-connect. Sharing a backup no longer means sharing a credential. |
| **On a new computer, it asks — never breaks** | Move to a new machine and Vyuha plainly asks you to re-paste the licence key from your purchase email and re-connect brokers. Your journal itself opens untouched. |

## New in v2.99.77

| Upgrade | What it gives you |
|---|---|
| **Multi-account edges sealed** | Every write now lands in exactly the account you are looking at: session plans can no longer drift across accounts from a stale tab, IPOs added in the All-accounts view go where you'd expect, and archiving your selected account moves you to a live one instead of stranding the screen. |
| **IPO exit charges use your rate card** | Exited IPOs are now priced by the same charges engine as every other delivery sell — from the editable rate config, not fixed numbers — so a budget change reaches them too. |
| **Deleting a playbook keeps its word** | "Its trades fall back to Untagged" is now literally what happens, and the confirmation tells you how many trades and session plans were touched. |

## New in v2.99.76

| Upgrade | What it gives you |
|---|---|
| **Clear pricing, in the app** | Two plans, stated plainly where you need them: **Pro — Annual ₹7,999/yr** (recommended then; Lifetime is now the recommended plan) and **Journal — Lifetime ₹29,999**. The free tier remains free forever — recording trades, every importer, backups. Prices shown in-app carry the date they were set, and the WhatsApp message quotes exactly what you saw. (historical price) |

## New in v2.99.75

| Upgrade | What it gives you |
|---|---|
| **Six brokers recognised automatically** | Paytm Money joins Dhan, Groww, Zerodha, Angel One and Upstox — its tradebook imports with the broker's own charge figures, per execution. Angel One's tax P&L (with its explicit MTF quantities) and Groww's order history now import too. And recognition got stricter: a file has to prove which broker it came from before Vyuha reads it as that broker, so the wrong broker's rates can never be applied by accident. |
| **Deleting is no longer forever** | Every delete first saves a snapshot of exactly what is being removed — trades, staged entries, chart screenshots and all. Put it back any time from Backup & Restore → Deleted items. You can also delete by date range, by import file, by broker, or exactly what the table is showing — always with a preview of the precise set and count first. |
| **Lenses — your book, six ways** | A new screen that regroups the same trades by month, broker, trade type, import file, setup or outcome. When an import looks wrong, one click shows exactly what that file produced, in isolation — and you can delete just that group from right there. |
| **A back button that knows where it goes** | The header grows a back control whenever there is an in-app screen to return to, labelled with where it will take you. Alt+← and the mouse's back button work too. |
| **Prices, in the app** | What a licence costs is now shown where you'd need it — no more asking on WhatsApp just to learn the number. |

## New in v2.99.30

| Upgrade | What it gives you |
|---|---|
| **Import from any broker** | Six brokers are recognised automatically (Paytm Money joined in v2.99.75). For every other one — Kotak Neo, Sahi, or one that launches next year — drop the CSV or XLSX and Vyuha asks you to match the columns once, then remembers it for that broker. Nothing is guessed: a layout Vyuha doesn't know produces a question, never a trade with the quantity in the price column. |
| **A new look** | A darker, calmer canvas; panels with depth instead of flat fills; and a colour language you can rely on — teal is something you can click, gold is money leaving your account, violet is a statistic about your trading. |
| **A new mark** | Three arcs in those same three colours around the व, with a ₹ coin. You'll see it on the installer, the taskbar or dock, the browser tab, and the cards you share. |
| **Readable tables** | Company names, brokers and segments now use a proper text face instead of the monospaced one meant for digits — far easier to scan. Your numbers stay monospaced, so the columns still line up. |
| **Faster updates** | The desktop build no longer does its work twice, so new versions reach you sooner. |

## New in v2.99.20

| Upgrade | What it gives you |
|---|---|
| **Equity only? F&O only?** | Settings → Workspace. Pick the book you actually trade and the other one's screens leave your sidebar and the Ctrl+K palette. Nothing is deleted, your totals still count everything, and switching back is one click. |
| **MTF shows the rate it is using** | The capital vs broker-funded split now appears only on MTF trades — not on delivery or intraday, where broker funding doesn't exist — and leads with the actual percentage for *your* stock on *your* broker's list. If the stock isn't on that list, it says so instead of guessing. |
| **Screenshots you can find** | Trades with a chart attached now show a paperclip and a count in the journal, so you can see at a glance which trades have evidence. The add-trade form tells you up front that you can attach one. |
| **Calendar you can open** | Click any day on the P&L calendar to see exactly that day's trades. Above it: your best and worst days marked in place and each month's net in its header. |
| **Drag the sidebar** | Reordering is now a drag: hover any screen or group, grab the grip, and drop it where you want. The row glows and a line shows where it will land. |

## New in v2.99.9

| Upgrade | What it gives you |
|---|---|
| **MTF across all 7 brokers** | Every broker's real MTF list is bundled — 10,500+ stocks with each broker's actual margin requirement. Add an MTF trade and your capital vs broker-funded splits itself at that stock's real rate, editable both ways. |
| **Which broker funds it cheapest** | Broker Costs now prices *your* stocks across every broker's MTF list and highlights the cheapest margin — and tells you when a stock is approved but not actually funded. (Sahi offers no MTF delivery.) |
| **MTF drift check** | Portfolio Risk flags open MTF positions whose margin requirement has moved since you entered — with the top-up amount a re-margin would demand. |
| **Chart screenshots at entry** | Save a trade and attach your chart screenshots right there — they stay with the trade for review. |
| **Export selected trades as PDF** | Tick trades in the journal → Export PDF → a clean report with full detail per trade. |
| **Your sidebar, your order** | Arrange screens and groups the way you work; Reset brings the default back. (Now a drag — see v2.99.20 above.) |

## New in v2.99.5

| Upgrade | What it gives you |
|---|---|
| **The व mark** | Vyuha's icon is now the Devanagari letter व hanging from its headline stroke, extended edge to edge like a price level. You'll see it on the installer, the taskbar or dock, the browser tab, and the stat cards you share. |
| **Tables you can read** | Row separators are actually visible now, table headers look like headers, and long option names no longer push your P&L columns off screen — the instrument stays pinned while you scroll sideways. |
| **Display density** | Settings → Preferences → Display density. Compact is the terminal look you know; Comfortable makes the whole interface a step larger. |
| **Light theme** | The teal used for links and buttons in the light theme is now dark enough to meet accessibility contrast standards. |

## New in v2.99

| Workspace | What it gives you |
|---|---|
| **Help Desk** | Every screen described — what it answers, its honesty rules, and what it deliberately won't do — searchable, with a direct link to each. |
| **Delete, honestly** | Select trades to delete, remove an imported file (you choose whether its trades go too), or clear by date/broker/segment. Every delete shows exactly what will go before it goes, and the audit log keeps the full record. |
| **Import overlap warning** | Importing a P&L export after a transaction report used to record the same trades twice. The preview now names the overlapping rows and the file they came from, before anything commits. |
| **My Default Settings** | Your first configuration is saved as a baseline. Change anything freely — one click brings preferences and rate tables back. Your licence, trial and data are never touched. |
| **Dismissible warnings** | Advisory panels can be dismissed and stay hidden until the situation they describe actually changes. |

## Also in v2.98

| Workspace | What it gives you |
|---|---|
| **ITR Pack → Schedules** | Your figures in the return's own item codes — Schedule CG (A3 short-term, B4 long-term), Schedule BP and Schedule CFL — with the form indicated (ITR-2 or ITR-3). STT is handled correctly per head: excluded from capital-gains deductions, allowed as a business expense against intraday and F&O. Since v3.3.0 the statutory sections quoted alongside these follow the Act in force for each year. |
| **Safer restore** | Restoring a backup no longer removes chart screenshots, and a restore that fails partway leaves your journal exactly as it was. |
| **Stronger backup passwords** | Encrypted backups use a much costlier key derivation. Files made with older versions still open. |
| **Clearer multi-account writes** | Adding or importing a trade while viewing all accounts now asks which account it belongs to. |

## Also in v2.97

| Workspace | What it gives you |
|---|---|
| **Data Quality** | A confidence score and direct fixes for incomplete basis, marks, stops, MTF, option, IPO, instrument, and attachment data. |
| **Sessions** | Plan the day before the open, then review trade count, cutoff, loss budget, watchlist, and playbook adherence after it. |
| **Rule Packs** | See which dated SEBI/broker assumptions power the radar, their sources, and when they need review. |
| **Scaling Quality** | Measure whether adds improved or harmed a staged position and replay fills over local EOD history. |
| **Options Journal** | Record IV, DTE, hedge status, expiry outcome, and adjustment families for seller-specific review. |
| **Accounts** | Keep separate broker/entity books or switch to an aggregate “All accounts” view. |
| **Backup & Restore** | Export the complete journal—including screenshots—optionally encrypted, and preview a restore before confirming. |

---

## Getting started

1. **Install** — on Windows, run `Vyuha_x.y.z_Windows-x64-Setup.exe`; Windows may
   warn about an unrecognised publisher, which is expected for an independently
   distributed app. On a Mac, open `Vyuha_x.y.z_macOS-Apple-Silicon.dmg` (or
   `…_macOS-Intel.dmg`) and drag Vyuha into Applications; the Mac app is not
   signed or notarised by Apple, so the first open needs System Settings →
   Privacy & Security → "Open Anyway". Full walkthrough:
   [`INSTALLATION_GUIDE.md`](INSTALLATION_GUIDE.md).
2. **Activate** — Settings → License, paste the `VYUHA-…` key from your
   purchase email. You get a **7-day full trial** before a key is needed.
3. **Import your trades** — Import → pick the kind of file you have.
4. **Read the tour** — [`GETTING_STARTED_DECK.html`](GETTING_STARTED_DECK.html),
   openable in any browser.

---

## Which file should I import?

This is the single most useful thing to get right, because it decides how much
Vyuha can tell you.

| Your file | What Vyuha can do with it |
|---|---|
| **Transaction / tradebook** (recommended) | Everything. Real dates, product type, and — for Zerodha/Angel One/Upstox/Paytm Money — execution times, which unlock the time-of-day analysis in Arjun's Eye. Paytm Money's tradebook also carries the broker's own per-trade charges, which Vyuha stores as the truth. |
| **Dhan Global Transaction Report** | Real dates and per-row broker charges. Delivery vs intraday is read from the charge rates themselves. No fill times (the column is a settlement stamp). |
| **Angel One Tax P&L** | Intraday, delivery, buyback, F&O — with the broker's own charges per row, and the only export that states **MTF quantity** directly, so funded positions tag themselves. |
| **Groww Order History** | Every executed order with dates and times. It has no price column (Vyuha derives price from value ÷ quantity, and says so) and no charges (estimated from Groww's rate card). |
| **P&L statement** | Totals only. No dates and no product column, so Vyuha asks you once which rows were delivery vs MTF, and the equity curve cannot plot them. |
| **Ledger** (Cash & Ledger) | Your **real MTF interest**, which appears in no other file. |

### Why Vyuha asks about MTF

An MTF position carries exactly the same STT and stamp duty as a delivery
position, and the financing interest is posted to your **ledger**, not to the
contract note. So no Dhan file can tell them apart — Vyuha asks rather than
guesses. If you connect the **Dhan API** (Import → Connect broker), the broker
states it outright and you are never asked again.

### Brokers with no API of their own — OpenAlgo (optional)

Groww and Paytm Money offer no trade-book API, but they can still pull
same-day fills into Vyuha through **OpenAlgo** — an open-source bridge you run
on your own computer. It is **off by default** behind an in-app disclosure,
because it means running one more program that holds a broker credential: your
broker login goes into **your own OpenAlgo instance, never into Vyuha**, the
data flows only from your broker to your machine, and Vyuha's pull is read-only
and goes through the same preview → charges → duplicate-check pipeline as every
file import. The **Import Help** tab has step-by-step cards for setting it up.
**Kotak Neo** has its own direct pull since v4.7.0 (Import → Connect broker →
Kotak Neo, today's trade book, not yet verified with a real account), and it
also works through OpenAlgo.

---

## What Vyuha will and will not do

- It **warns; it never blocks.** You can add, edit or delete any trade at any
  time, including adding an entry to a position you have already closed. Vyuha
  will tell you the consequence and then do what you asked.
- It **never invents a number.** An open position with no mark price has no
  unrealised result, so it appears in neither "in gain" nor "in loss" — and the
  screen says so instead of quietly counting it as flat. A sale with no
  purchase on record is held out of your win rate rather than scored as a 100%
  winner.
- It **never places, closes, or changes an order.** Breach alerts say "check a
  live quote and review your plan". Auto-update asks before installing.

---

## Your data

Everything lives in one SQLite file on your machine:

```
Windows: %APPDATA%\in.vyuha.tradejournal\vyuha.sqlite
macOS:   ~/Library/Application Support/in.vyuha.tradejournal/vyuha.sqlite
```

**Back it up** from Backup & Restore inside the app. The backup includes the complete
database plus screenshot attachments; set a password when the file will leave your machine.
It carries your journal but **not** your licence key — the key is left out on purpose, so a
shared backup can never leak it — so keep the key email as well. You can still copy the
SQLite file for a quick local snapshot.
The uninstaller offers a "Delete the application data" checkbox — at uninstall, and
mid-upgrade if you choose to uninstall the old version first. Ticking it erases that whole
folder: journal, licence key and attachments. Before it runs, Vyuha copies your journal
database and licence key (both live in `vyuha.sqlite`), the pre-migration backups it took
for you and your attachments to `Documents\Vyuha-backup-<date>` and asks you to confirm;
Cancel keeps everything in place, and if the copy cannot be made the uninstall stops with
nothing removed. Leave the box unticked to keep the data where it is; a new version
migrates it in place after taking its own pre-migration backup.

---

## Help

Questions, a broker file that will not import, or a licence problem — reply to
your purchase email or message the WhatsApp number on your invoice. Sending the
file that failed is the fastest route to a fix; it never leaves your machine
unless you attach it yourself.
