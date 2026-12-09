# Privacy

**Last updated:** 2026-11-19 · **Applies to:** Vyuha v4.8.0 and later

Vyuha Desktop has no account, no server and no telemetry. This page exists because that
claim deserves to be written down precisely rather than asserted in a slogan —
including the parts that are not absolute. It describes the desktop app; a web
platform is in development and will get its own statement here.

## What we collect about you

**Nothing.** There is no analytics SDK, no crash reporter, no usage tracking, no
device fingerprint sent anywhere, and no account to create. We cannot see your
trades, your P&L, your broker, your symbols, or whether you ever opened the app.

## Where your data lives

One SQLite database file on your own computer, plus a folder of any screenshots
you attached:

```
Windows: %APPDATA%\in.vyuha.tradejournal\vyuha.sqlite
macOS:   ~/Library/Application Support/in.vyuha.tradejournal/vyuha.sqlite
```

Copy that file and you have backed up your entire trading history. Delete it and
it is gone — including from us, because we never had it.

Ticking the uninstaller's "Delete the application data" checkbox erases that folder, so
before it can, a non-update uninstall first writes an unencrypted copy of the journal to
`Documents\Vyuha-backup-<date>` (your licence key and any saved broker credentials are inside it
in encrypted form, and the copy also carries `vault.key`, the key that unlocks them — which works
only for the same Windows user on the same PC. To restore after a reinstall, close the app and
copy BOTH `vyuha.sqlite` — with any `vyuha.sqlite-wal` / `vyuha.sqlite-shm` beside it — and
`vault.key` back; keep your purchase message anyway, in case you move to another machine).
That copy is still on your own machine, but a Documents
folder redirected to OneDrive (or any other sync client) will sync that copy along with
everything else, so move or delete it if you would rather it did not.

## The network requests Vyuha Desktop makes

Exactly four kinds, and only one of them is automatic:

1. **At launch, once — automatic and not switchable off.** Vyuha asks GitHub
   whether a newer signed release exists, and downloads the licence-revocation
   list. Both are **download-only**: the request carries no account, no
   identifier, no machine ID and nothing about you or your trades. The same
   public files are served to everyone, and we cannot tell who fetched them. If
   you are offline it fails silently and the app carries on.
2. **End-of-day market data — only if you switch it on.** Downloads the free
   NSE/BSE bhavcopy to value open positions, and to compute the Market Atlas
   from bars kept on this machine. Off by default. Two shapes, one public
   archive (`nsearchives.nseindia.com`), and nothing is uploaded:
   *the daily file* — one download per trading day, only while end-of-day
   auto-MTM is on, and, with auto-MTM on, a catch-up of up to 10 missing past
   daily files per app open from the same archive, 1.5 seconds apart, until
   your 252-day window is complete; and *the history backfill* — up to 252
   past daily files, one every 1.5 seconds, and only when you press the
   button and confirm it. And, if you switch each on (each is off by
   default, and each asks you to read what it downloads first), the F&O
   bhavcopy and the F&O ban list, from the same host: one F&O file each
   trading evening, from which each contract's close (options) or settlement
   price (futures) is stored here, and the day's securities-in-ban file, kept
   as a dated history — a day that could not be downloaded is shown as
   unknown, never as no ban.
   The backfill is never automatic, it can be stopped at any point, and
   whatever it has already saved is kept. These files are the same public
   market data served to everyone: they carry no account, no identifier and
   nothing about you or your trades. If you would rather download nothing at
   all, you can drop bhavcopy files you already have straight into Atlas
   instead — that path makes no network request whatsoever.
3. **Broker API pulls and the Live Desk price poll — only when you start one,
   when you have switched on the once-a-day auto-pull of your saved brokers at
   launch, or when you have chosen the bridge, Upstox or Angel One as the Live
   Desk's price source.** If you connect a broker (Zerodha, Dhan, Angel One, Upstox, Fyers,
   Kotak Neo or Nuvama — or another broker through the OpenAlgo bridge you run
   on your own machine), Vyuha talks to *that broker's* API to fetch your own
   trades. Dhan's
   connect-once PIN+TOTP mode makes one extra sign-in call, and it goes only to
   Dhan's own endpoint (`auth.dhan.co`) — never anywhere else.
   The Fyers, Kotak Neo and Nuvama pulls are documented, not yet verified with
   a real account, and each shows what it stores and calls, and asks you to
   accept it, before anything is saved. Fyers: your App ID and App Secret are
   stored; Vyuha calls `api-t1.fyers.in` only when you pull — to exchange the
   code you paste back after logging in on Fyers' own page, to read your Fyers
   client id and to read today's trade book — and keeps that day's token until
   the day ends. It also keeps your Fyers client id from your first pull, so a
   pull made with a different Fyers login is refused rather than imported into
   that account. Kotak Neo: your Trade API access token, registered mobile
   number, UCC, MPIN and TOTP secret are stored; each pull — and, if you switch
   on the once-a-day auto-pull, one pull at launch — signs in afresh at
   `mis.kotaksecurities.com` and reads the trade book from a
   `*.kotaksecurities.com` address Kotak's login names (any other address is
   refused); nothing from the session is kept. Nuvama: your API key and API
   secret are stored; Vyuha calls `nc.nuvamawealth.com` only when you pull — to
   sign in with the id you paste back after logging in on Nuvama's own page,
   and to read today's trade book — and keeps that session until it ends (at
   most eight hours, never past 12:30 AM). It also keeps your Nuvama user id
   from your first login, so a pull made with a different Nuvama login is
   refused. The API secret travels to Nuvama as
   a password field over HTTPS, and Vyuha never looks up or sends your public
   IP address. Your Fyers and Nuvama password and PIN are never stored — you
   type them into the broker's own page, never into Vyuha. From all three, Vyuha stores the trades it reads, never the raw
   response, and none of them can place, modify or cancel an order.
   That same bridge can also price your open positions: while the Live Desk is
   open and in the foreground during market hours, Vyuha holds one streaming
   connection to it and receives prices as they change, and asks it at the
   interval you set in Settings → Live feed (1–5 seconds) only for a symbol the
   stream has not priced for 30 seconds — or for every symbol while the stream
   is unavailable. Both stop when the desk closes or goes to the background and
   at the end of the live window (about 15:50 IST); the streaming connection
   itself closes within 30 seconds of the desk closing. Each request carries the
   trading symbols and exchanges of the positions you have open and nothing else
   about them — no quantity, no entry price, no P&L, no account — and the stream
   carries the same symbols and exchanges, plus your OpenAlgo API key once per
   connection, in the message that signs it in. The stream goes to the same
   machine as the bridge address: OpenAlgo's streaming port 8765 there, or the
   streaming address you saved for that instance, which Vyuha refuses on any
   other machine; like the `http://` address, a `ws://` stream is not
   encrypted. Outside the live window nothing streams and nothing repeats: the
   desk asks for the last prices once each time it connects — plus one `/funds` request
   each time you check the connection and each time the desk opens or its price
   stream reconnects, to the same bridge with the same key, keeping nothing from
   the answer but that it replied and how long it took — and one version read
   (`/auth/app-info`, which carries nothing, not even the key) after each of
   those and before each trade pull, used only to warn, or to refuse the pull,
   when the bridge is older than the minimum release the OpenAlgo setup guide
   names. Only if you have also switched on Telegram stop/target messages
   (Pro, item 4), the bridge is asked the same way outside the desk too: about
   once a minute during market hours while Vyuha is open, minimised included,
   for the open positions of every account that carry a recorded stop,
   trailing stop or target, each only while its own market is trading — the
   same symbols and exchanges and nothing else about them, held in memory and
   never written to your journal. It is off until you
   switch the integration on, accept the disclosure and pick that source, it
   goes to your own machine
   (`http://127.0.0.1:5000`) unless you enter another address, and the prices
   it shows are never written to your journal as ticks: one mark per position
   per day is saved — written by the app itself once the desk reconnects at
   15:46 IST while it is open, or the next time you open it that day, and never
   at the weekend or on an exchange holiday. A price you type yourself is that day's mark: the automatic close-of-session mark does
   not overwrite it, and typing after the close replaces the
   automatic one; any bhavcopy applied for that day — the Auto-MTM job if you have switched it on, a file you drop or paste yourself, or the history backfill — replaces it with the exchange close.
   Upstox can price the desk instead, on the same terms and behind the same
   switch: the poll then goes to Upstox's own API host (`api.upstox.com`) and
   reuses the read-only Analytics token you already saved under Import →
   Connect broker — the same token the trade import uses, which Upstox issues for
   about a year, so there is no daily sign-in to do. It carries the instrument
   keys of the open positions of the selected account, at most 500 of them,
   once every 1–5 seconds while the desk is open, and nothing else about
   them — no quantity, no entry price, no P&L, no account. Only if you have
   also switched on Telegram stop/target messages (Pro, item 4), the same host
   is asked about once a minute during market hours while Vyuha is open,
   minimised included, for the equity positions of every account that carry a
   recorded stop, trailing stop or target — the same keys and nothing else.
   Equities only in
   this release. Futures and options rows are not priced by this feed: each
   shows the position's recorded close, or a dash when no close is
   recorded, and says so on the row. The prices stay on this machine: never
   uploaded, never resold — except the one price each Telegram stop/target
   message carries to your own chat, once you have switched those on.
   Angel One can price the desk instead, on the same terms and behind the same
   switch, from the credentials you already saved under Import → Connect
   broker. Vyuha signs in to Angel One's own API host
   (`apiconnect.angelone.in`) — the host the Angel One trade pull already
   uses, so this adds no new one — at most once a day while Vyuha stays open,
   again after a relaunch, after Angel One's 5 AM IST session flush, or when
   you re-save the credentials, and again when you switch the selected
   account, including to or from All accounts. Each sign-in sends four things:
   the client code, the PIN, the one-time code derived from the TOTP secret —
   the secret itself is never sent — and the SmartAPI app key, with nothing
   for you to click. If a sign-in is refused, Vyuha tries at most three times
   and then stops until you re-save the credentials or relaunch Vyuha. If
   Angel One reports an accepted session invalid, Vyuha signs in at most three
   times in a row without a priced answer in between, and then stops until you
   re-save the credentials or relaunch Vyuha. Against that
   same host it looks up, once per symbol, the token Angel One prices by, and
   keeps that mapping on this machine. It then asks for prices in batches of at
   most 50 symbols, at most one request a second, every 3, 5 or 10 seconds
   depending on how many scrips you hold open, and only for the open positions of
   the selected account, at most 500 of them, and for nothing else about them —
   no quantity, no entry price, no P&L, no account. Only if you have also
   switched on Telegram stop/target messages (Pro, item 4), the same host is
   asked about once a minute during market hours while Vyuha is open,
   minimised included — which can open the day's session even when the desk
   was never opened — for the equity positions of every account that carry a
   recorded stop, trailing stop or target, through the one session the desk
   last used, and for nothing else about them. Equities only in this
   release. Futures and options rows are not priced by this feed: each shows
   the position's recorded close, or a dash when no close is recorded,
   and says so on the row.
   The prices stay on this machine: never uploaded, never resold — except the
   one price each Telegram stop/target message carries to your own chat, once
   you have switched those on.
   Your credentials are encrypted at rest, bound to your
   machine, and sent nowhere except the broker itself. We never see them.
4. **The Telegram path — an end-of-day digest and, if you turn them on (Pro),
   stop/target alerts during market hours. Only if you switch it on, and this
   one is an upload.** Both go to a Telegram bot you create yourself, which
   means their content transits and is stored on Telegram's servers. Both are
   off by default and can only be enabled behind one disclosure that says
   exactly that; the alerts are part of Vyuha Pro and have a switch of their
   own on top of it.
   *The digest* sends a summary of your own recorded numbers, once per market
   day.
   *The alerts* send one message when the price your chosen live feed returns
   (item 3) is through a stop, trailing stop or target you recorded. Each
   carries the symbol, that price, the recorded level, the time of the check
   in IST, the feed's name and — only when you have more than one account —
   the account's name; never a quantity and never a rupee figure. At most 20
   go out a day, then one summary line for the rest, and one per trade per
   kind per day. They are checked about once a minute during market hours
   while Vyuha is open, minimised included, each position only while its own
   market is trading; the end-of-day feed gives none, and commodity and
   currency positions are never checked. An alert is best-effort: a closed
   app, a feed that does not answer or a blocked Telegram means no alert.

<!--
  Item 3, second paragraph — every claim and the code that performs it:
  (Line numbers drift; each carries the identifier it points at, so grep the name.)
    • one streaming connection, market hours only (v4.7.0 C7)
                                  createOpenAlgoStream() in lib/quotes/openalgo-stream.ts,
                                  held by the memoised provider, opened lazily by the first
                                  subscribe() and never outside isWithinLiveWindow()
    • 30 s with no streamed price → asked the old way
                                  STREAM_QUIET_MS (30_000) / isQuiet() in
                                  lib/quotes/openalgo-stream.ts; pump() in
                                  lib/quotes/openalgo.ts asks /multiquotes for the quiet
                                  keys only (none when every key is fresh); a closed or
                                  refused socket leaves every key quiet
    • 1–5 s, user-set interval  lib/quotes/openalgo.ts (REFRESH_SECONDS_MIN/MAX/
                                  DEFAULT + clampRefreshSeconds()); subscribe()'s
                                  `setInterval(() => void pump(true), periodMs)`,
                                  cleared when the last subscription ends
    • stop at the window's end  app/api/live/stream/route.ts msUntilLiveWindowEnd() →
                                  windowTimer → unsubscribe() (owner answer Q4)
    • closes within 30 s        STREAM_CLOSE_GRACE_MS (30_000): zero held keys closes
                                  the socket after that grace
    • key once per connection   the socket's open handler sends
                                  { action: "authenticate", api_key } and nothing else
                                  carries the key; sendSubscription() sends only
                                  { symbol, exchange } pairs, mode STREAM_MODE, request_id
    • same machine, port 8765   openAlgoStreamUrl() in lib/import/api/openalgo.ts (the
                                  saved host's hostname on OPENALGO_WS_PORT, or the saved
                                  streaming address); normalizeOpenAlgoStreamUrl() refuses
                                  a streaming address whose hostname is not the bridge's
    • the desk's poll: only while the desk is open
                                  app/api/live/stream/route.ts (the SSE route is
                                  what starts and aborts the subscription)
    • the alert check (v4.7.0 C5): about once a minute, market hours, Vyuha open
                                  components/system/telegram-alert-runner.tsx (the
                                  root-layout runner; mounted only with Telegram AND
                                  alerts on; no visibilitychange pause, ruling TG2)
                                  → POST /api/telegram/alerts → runTelegramAlerts()
                                  in lib/jobs/telegram-alerts.ts (alertsGate(): Pro,
                                  disclosure, alerts switch, a live feed, the
                                  position's own market open per
                                  lib/domain/market-calendar.ts; ONE snapshot via
                                  peekLiveFeedProvider(); every account, keys only
                                  for positions with a recorded level)
    • symbols + exchange, nothing else
                                  lib/quotes/openalgo.ts:357-361 (snapshot()'s
                                  `symbols` array → post(…, "multiquotes", { symbols })),
                                  :325 (the whole body: `JSON.stringify({ apikey:
                                  creds.apiKey, ...extra })`), openPositionKeys() in
                                  app/api/live/stream/route.ts (open positions of the
                                  selected account, capped at MAX_KEYS = 500 in that same
                                  file — identifiers, not line numbers, they move)
    • /funds on a check AND on    lib/quotes/openalgo.ts:450 (health()'s
                                  `await post(gate.creds, "funds", {})`), answer discarded
                                  :459-460 (`Math.max(0, now() - started)` and nothing else);
      every desk/stream connect   called by provider.health() in app/api/live/feed/route.ts
                                  and by provider.health() in app/api/live/stream/route.ts
                                  and in components/live/load-desk.ts (every desk render)
    • the close-of-session mark   app/api/live/stream/route.ts writes it through
                                  shouldPersistMark()/persistDailyMarks() when the desk's stream
                                  connects after the day's official close; the desk reconnects once
                                  at 15:46 IST. Already-marked is per symbol per IST day.
    • loopback default            lib/domain/openalgo-disclosure.ts OPENALGO_DEFAULT_HOST,
                                  isLocalOpenAlgoHost(); the poll's only host is
                                  normalizeHost(creds.host), lib/quotes/openalgo.ts:317-320
                                  (post(): `const base = normalizeHost(creds.host)` → the
                                  one doFetch of `${base}/api/v1/${path}`)
    • opt-in, behind the disclosure
                                  openAlgoGate() + isAckCurrent(), applied server-side in
                                  lib/quotes/openalgo.ts:156-162 (readGateFromDb(): the
                                  settings select → `if (!gate.allowed) return
                                  { state: "disabled" … }`)
    • no tick is written          lib/quotes/openalgo.ts subscribe() (whose pump() only
                                  delivers to onTick) writes nothing, and
                                  lib/quotes/openalgo-stream.ts imports no database module;
                                  lib/quotes/persist-mark.ts writes ONE row per position
                                  per IST day into mtm_prices
  This is the SAME kind of request as the pull above — the user's own broker
  bridge, only when they switched it on — so the four-kinds claim below is
  unchanged and still literally true.

  Item 3, third paragraph (v4.2) — the Upstox poll, and where each claim is
  enforced. Identifiers, not line numbers, because they move:
    • one host, api.upstox.com  the Upstox quote provider's `egressDescription`
                                in lib/quotes/* names api.upstox.com and no
                                other host, and tests/quotes-egress-guard.test.ts
                                refuses any provider that names a host THIS file
                                does not disclose. The host is already the one
                                the Upstox trade pull uses.
    • the saved Analytics token the same credential as that pull
                                (lib/import/api/upstox.ts), read from the
                                encrypted broker credentials — no second login,
                                and Upstox's own token type is read-only
    • 500 keys, every 1–5 s     openPositionKeys() and MAX_KEYS in
                                app/api/live/stream/route.ts (the same cap and
                                the same clamped interval as the bridge)
    • equities only             futures and options rows are not priced by this
                                feed: each shows the position's recorded close,
                                or a dash when no close is recorded,
                                and says so on the row. Nothing in this tree
                                writes the contract-keyed mark a derivative
                                would otherwise read, so the sentence this
                                replaces promised a value that does not exist
                                (v4.2 fix wave, B-5)
  Still the same KIND of request — the user's own broker, only when they
  switched it on and picked it — so "four kinds" is unchanged again.

  Item 3, fourth paragraph (v4.2) — the Angel One poll. Identifiers, not line
  numbers, because they move:
    • NO NEW HOST                 apiconnect.angelone.in is already the host the
                                  Angel One trade pull signs in to and reads
                                  from. The desk poll adds VOLUME to a disclosed
                                  host, not a host — which is why "four kinds"
                                  is unchanged a third time. The Angel One quote
                                  provider's `egressDescription` names that host
                                  and no other, and
                                  tests/quotes-egress-guard.test.ts refuses any
                                  provider naming a host THIS file does not
                                  disclose.
    • the sign-in, as a PROCESS   Angel One flushes every session at 5 AM IST.
      rule                        The jwt is cached IN MEMORY by
                                  `angelOneSessionExpiresAt()`, and the adapter
                                  holding it is rebuilt when the connection row
                                  changes — so the honest ceiling is "at most
                                  once a day while Vyuha stays open, again
                                  after a relaunch, after Angel One's 5 AM IST
                                  session flush, or when you re-save the
                                  credentials", not once per calendar day
                                  (v4.2 fix wave, B-7; all four triggers named
                                  per owner ruling C-2). A FIFTH was added per
                                  owner ruling D-1 (2026-09-08): the memo key
                                  `liveFeedInstanceKey()` in
                                  lib/quotes/registry.ts carries the SELECTED
                                  ACCOUNT, because the connection row every
                                  adapter reads is that account's own, so
                                  switching account — including to or from the
                                  aggregate "All accounts" view — rebuilds the
                                  instance and signs in again on the next
                                  poll. Re-save and account switch are that
                                  key's fields; the other three triggers are
                                  the process lifetime and the session clock.
    • two ceilings, not one       A REFUSED sign-in stops after three attempts
                                  until the credentials are re-saved or Vyuha
                                  is relaunched (C-2, P-3; round-5 D-1). A
                                  session that was ACCEPTED and is later
                                  reported invalid stops after three
                                  consecutive invalidations with no priced
                                  answer between them, until a re-save or a
                                  relaunch; a priced answer resets that count
                                  and the 5 AM IST flush re-login never counts
                                  toward it (owner ruling C-1). Without the
                                  second, an invalidated session was re-minted
                                  on the very next poll.
    • FOUR things are sent, and   `angelOneLogin()` in lib/import/api/angelone.ts
      the TOTP SECRET is not      posts `clientcode`, `password` (the PIN) and
      one of them                 `totp` — a code minted at call time — under
                                  `smartApiHeaders(creds.apiKey)`, which carries
                                  the SmartAPI app key in `X-PrivateKey`. The
                                  base32 secret stays in the encrypted broker
                                  credentials on this machine. Nothing new is
                                  asked of the user and no second credential is
                                  stored (owner ruling C-4).
    • three tries, then stop      a refused sign-in is retried at most three
                                  times before the adapter stops until the
                                  credentials are re-saved or Vyuha is
                                  relaunched, so a wrong PIN is
                                  three refusals and not one per poll (owner
                                  ruling C-2).
    • the token look-up           Angel One prices by its own instrument token,
                                  so each symbol is resolved once against the
                                  same host and the mapping is kept locally.
    • 50 to a batch, 1 req/s,     the tiers in lib/quotes/types.ts
      3 / 5 / 10 s                (angelOneCadenceSeconds: 50 or fewer → 3 s,
                                  51–200 → 5 s, 201–500 → 10 s) and the rate
                                  guard in lib/quotes/rate-guard.ts
    • 500 keys, selected account  openPositionKeys() / MAX_POSITION_KEYS in
                                  lib/quotes/persist-mark.ts (invariant 8)
    • equities only               futures and options rows are not priced by
                                  this feed: each shows the position's recorded
                                  close, or a dash when no close is
                                  recorded, and says so on the row (v4.2 fix
                                  wave, B-5 — the same correction as the Upstox
                                  paragraph above, and the same literal)
-->

That is the complete list for Vyuha Desktop. There is no fifth thing.

## Your credentials and licence key

Broker API credentials, TOTP secrets and your licence key are stored
**encrypted**. On Windows the key is normally bound to your machine and your
Windows user profile (if Windows' own encryption is unavailable, to the machine
only). On macOS it is bound to this Mac's hardware identity, not to your user
account. On either system this protects a copied file; it does not protect
against software already running on your computer. A copy of the database file
alone — synced, shared or stolen — carries nothing usable.

Backups deliberately **exclude** your licence key and broker credentials, so
sharing a backup file never shares a credential.

## What we know about buyers

Only what you tell us during the purchase conversation: the email address your
licence is issued to, and whatever payment reference you send. That is kept in a
private file on the owner's machine so a lost key can be reissued and support
requests can be matched to a purchase. It is not uploaded, not shared, and not
used for marketing.

Your **Key ID** (the short `A1B2-C3D4-E5` code) identifies a licence without
exposing it — that is why support asks for the Key ID and never the key itself.

## The honest limits

- The launch check tells GitHub your IP address, the same as visiting any
  website would. We do not receive it or see it.
- If you connect a broker, that broker knows what you asked for. Their privacy
  policy governs that, not ours. The same goes for Telegram if you enable the
  digest.
- Rolling back to an older version after using v3.6 features leaves rows the
  old version does not manage — capital goals and brought-forward loss entries
  stay in the database untouched, but the old version cannot show or edit them.
- Nothing here protects a compromised computer. Encryption at rest defends the
  file, not a machine someone else is already running code on.

## Questions

The WhatsApp number and email on your invoice.
