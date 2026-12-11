import { NextResponse } from "next/server";
import { isSameOrigin } from "@/lib/security/same-origin";
import { istClock, liveWindowOn } from "@/lib/domain/market-calendar";
import { getSelectedAccountId } from "@/lib/queries/accounts";
import { getTrackerTrades } from "@/lib/queries/trades";
import { isWithinLiveWindow } from "@/lib/quotes/mapping";
import { catchUpDailyMark } from "@/lib/quotes/persist-mark";
import { getLiveFeedProvider } from "@/lib/quotes/registry";
import { quoteKeyId, type Quote, type QuoteKey, type Unsubscribe } from "@/lib/quotes/types";
import { positionKeys } from "@/lib/live/position-keys";
import { tenantRoute } from "@/lib/platform/storage/tenant-context";
import { AsyncResource } from "node:async_hooks";

/**
 * `GET /api/live/stream` — the Live Desk's one Server-Sent Events channel.
 *
 * WHY SSE FROM THE SIDECAR AND NOT A SOCKET FROM THE PAGE: 03D §2.10 assumed
 * the WebView was served from `https://tauri.localhost` (mixed content); in fact
 * the shell navigates to the sidecar at `http://127.0.0.1:{PORT}`
 * (src-tauri/src/lib.rs — corrected v4.9.0 W0). Keeping providers server-side
 * still keeps broker sockets and tokens out of the page. Every provider therefore
 * lives server-side and the UI holds one `EventSource`. This is also exactly
 * the code path the hosted web product needs, which is why it is a route and
 * not a Tauri IPC call — the app layer holds zero IPC by design.
 *
 * Frames: `snapshot` once on connect (never extrapolate across a gap — a
 * reconnect gets a fresh snapshot because it is a fresh request), then `tick`
 * frames coalesced to one per 250 ms however fast the provider pushes, then a
 * `heartbeat` every 25 s so an idle EOD desk still proves the pipe is open.
 * The opening `retry:` field is jittered so a sidecar restart does not bring
 * every desk back on the same 1 s boundary.
 *
 * ACCOUNT SCOPE (invariants 8 and 9): the account id is read PER REQUEST from
 * `getSelectedAccountId()` and the symbol set comes from the account-scoped
 * `getTrackerTrades()`. Never a module global — a cached account id in a
 * long-lived stream is a cross-tenant leak the day this ships on the web. This
 * route reads only; id 0 stays a view.
 *
 * TENANCY (v5.0 W1, review R1 revisions 6 + 7): this stream OUTLIVES
 * tenantRoute's lease — the handler returns the Response long before the
 * stream ends. It is safe only because `new ReadableStream({ start })` runs
 * start() synchronously INSIDE the tenant scope, so its timers and
 * `catchUpDailyMark()` inherit the request's tenant, and every DB access
 * re-resolves through the `db` / `sqlite` proxies. The provider INSTANCE
 * (lib/quotes/registry.ts) is one per tenant since W2 C-STATE, and its poll /
 * pump timers are bound to the tenant that built it (tenant-memo's
 * tenantBinder). NEVER capture
 * `currentHandle()` (or any resolved connection) in this file — a held handle
 * is the lease-less, evictable thing the proxies exist to avoid
 * (tests/tenant-route-binding.test.ts fails on the identifier). `cancel()` and
 * the `abort` listener are invoked from the CALLER's context, not the scope, so
 * the teardown they run (which calls the provider's `unsubscribe()`) is bound
 * to the stream's tenant at creation with `AsyncResource.bind`.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One React commit per 250 ms regardless of tick rate (spec §4.2). */
const COALESCE_MS = 250;
/** Idle keep-alive. Under any proxy's 30–60 s idle timeout. */
const HEARTBEAT_MS = 25_000;

/**
 * The open positions of the SELECTED account, as provider keys. The rule itself
 * (open predicate, symbol/exchange/contract, dedupe, ≤ 500) lives in
 * `lib/live/position-keys.ts` since v4.7.0 C5, shared with the Telegram alert
 * job; THIS route's half is the account scope — `getTrackerTrades()` reads the
 * selected account only (invariant 8).
 */
function openPositionKeys(): QuoteKey[] {
  return positionKeys(getTrackerTrades());
}

/**
 * Milliseconds until the live window closes, or null outside it (v4.7.0 C7,
 * owner answer Q4). The SAME calendar answer `isWithinLiveWindow()` gives —
 * that predicate holds through the whole of the window's last minute
 * (`minutes <= endMin`), so the window closes at the start of the next one.
 * IST sits a whole number of minutes from UTC, so an IST minute boundary is a
 * UTC minute boundary and the epoch's own minute remainder is exact.
 */
function msUntilLiveWindowEnd(now: Date): number | null {
  const { date, minutes } = istClock(now);
  const w = liveWindowOn(date);
  if (!w || minutes < w.startMin || minutes > w.endMin) return null;
  return (w.endMin + 1 - minutes) * 60_000 - (now.getTime() % 60_000);
}

/**
 * Which path priced a tick batch (v4.7.0 C7, review R5): `"stream"` when at
 * least one quote in it was pushed (`staleness: "tick"`), else `"poll"`. Per
 * BATCH, never per instance — the strip reads the last tick's value.
 */
function transportOf(batch: readonly Quote[]): "stream" | "poll" {
  return batch.some((q) => q.staleness === "tick") ? "stream" : "poll";
}

export const GET = tenantRoute(async function GET(req: Request): Promise<Response> {
  if (!isSameOrigin(req)) {
    return NextResponse.json(
      { ok: false, message: "This stream only answers the app itself." },
      { status: 403 },
    );
  }

  const accountId = getSelectedAccountId();
  const keys = openPositionKeys();
  // THE STORED SELECTION, resolved exactly as `app/api/live/feed/route.ts`
  // resolves it. `getQuoteProvider()` takes the stored value as an ARGUMENT and
  // was called with none, so this stream always built the end-of-day provider —
  // a user who had chosen "My typed marks" had the desk read the bhavcopy
  // behind their choice, on the one screen that promises nothing is fetched.
  const provider = await getLiveFeedProvider();
  const encoder = new TextEncoder();

  let closed = false;
  let unsubscribe: Unsubscribe = () => {};
  let flushTimer: ReturnType<typeof setInterval> | undefined;
  let beatTimer: ReturnType<typeof setInterval> | undefined;
  let windowTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Set once this stream's subscription has ended at the live window's end
   * (v4.7.0 C7 fix D-C7-2, owner answer Q4). From then on every heartbeat says
   * `streaming: false`, and `lib/live/stream-link.ts` drops the strip to
   * `Connected · … · not streaming` and forgets the transport. A stream that
   * never subscribed sends heartbeats WITHOUT the field, exactly as before.
   */
  let streamingEnded = false;
  const pending = new Map<string, Quote>();
  /**
   * The teardown, hoisted out of `start()` so `cancel()` can run the SAME one.
   * `cancel()` used to mirror it by hand and drifted: it never removed the
   * abort listener, so a cancelled body left a listener on a signal that
   * outlives the stream.
   */
  let shutdown: () => void = () => {
    closed = true;
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          shutdown(); // the client went away mid-write
        }
      };
      const send = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

      // Bound to THIS scope (revision 7): cancel() and the abort event call it from outside.
      shutdown = AsyncResource.bind(() => {
        if (closed) return;
        closed = true;
        if (flushTimer) clearInterval(flushTimer);
        if (beatTimer) clearInterval(beatTimer);
        if (windowTimer) clearTimeout(windowTimer);
        try {
          unsubscribe();
        } catch {
          /* a provider that throws on unsubscribe must not leak the stream */
        }
        req.signal.removeEventListener("abort", shutdown);
        try {
          controller.close();
        } catch {
          /* already closed by the platform */
        }
      });

      if (req.signal.aborted) return shutdown();
      req.signal.addEventListener("abort", shutdown);

      // Jittered reconnect hint, never a fixed 1 s (spec §4.2).
      write(`retry: ${2000 + Math.floor(Math.random() * 1500)}\n\n`);

      // EVERY `await` below is a place the client can go away: the abort runs
      // shutdown() on another turn, and the continuation resumes into a closed
      // controller. So `closed` is re-checked after each one, BEFORE anything
      // that creates a timer or subscribes a provider — that check is the only
      // thing standing between an aborted connect and two intervals that
      // nothing will ever clear.
      const health = await provider.health(); // never throws, by contract
      if (closed) return;
      const marketOpen = isWithinLiveWindow(new Date());

      let quotes: Quote[] = [];
      if (keys.length > 0) {
        try {
          quotes = [...(await provider.snapshot(keys, req.signal)).values()];
        } catch (e) {
          // A provider that is not enabled (or is offline) must degrade the
          // pill, not blank the desk: the snapshot still ships, empty, with the
          // reason attached.
          health.ok = false;
          health.reason = e instanceof Error ? e.message : "The quote provider could not be read.";
        }
      }
      if (closed) return;

      // ── THE AUTOMATIC DAY MARK (owner answer Q25) ────────────────────────
      // `persistDailyMarks()` shipped with ONE caller — the "Save today's
      // mark" button — so the promised "one mark per position per day, from
      // the last price of the session" only happened when somebody pressed a
      // button on the Settings card. Connecting the desk is the moment the app
      // holds a fresh snapshot of exactly the open positions, so the catch-up
      // runs HERE, on the snapshot already in hand: no second network call,
      // and the machine that had the feed open at 15:30 is the one that
      // writes. `catchUpDailyMark()` is a no-op for a non-streaming (or mock)
      // provider, before 15:30 IST, on a weekend, and on a day already
      // stamped, and it never throws — a failed mark must not cost the desk
      // its stream.
      await catchUpDailyMark(provider.capabilities, quotes);
      if (closed) return;

      send("snapshot", {
        accountId,
        provider: provider.id,
        capabilities: provider.capabilities,
        health,
        marketOpen,
        symbols: keys.length,
        quotes,
      });

      // Streaming providers only, and only inside the live window (`liveWindowOn`,
      // ~15:50 IST at its latest; the window-end timer below ends it). A polled
      // or end-of-day provider reports streaming:false and is never started,
      // so the desk can never call a stale print "live".
      if (provider.capabilities.streaming && marketOpen && keys.length > 0) {
        try {
          // `onEnd` (v4.7.0 C7, review R2): the provider ended this
          // subscription itself — its instance was replaced (an account
          // switch, a key re-save, the slider). Close the stream; the client
          // reconnects on the `retry:` hint and gets a fresh snapshot, the
          // current account's keys and the current instance.
          unsubscribe = provider.subscribe(
            keys,
            (q) => pending.set(quoteKeyId(q.key), q),
            req.signal,
            () => shutdown(),
          );
          if (closed) return;
          const flush = () => {
            if (pending.size === 0) return;
            const batch = [...pending.values()];
            pending.clear();
            send("tick", { provider: provider.id, quotes: batch, transport: transportOf(batch) });
          };
          // INSIDE the try, because a flush timer without a subscription is a
          // timer that can never have anything to flush: `pending` is filled
          // only by the callback above, so a refused subscribe used to leave an
          // interval waking 4× a second for the life of the connection.
          flushTimer = setInterval(flush, COALESCE_MS);
          // THE WINDOW'S END (owner answer Q4): this route unsubscribes itself
          // when the live window closes — the stream AND the fallback poll
          // stop, what arrived inside the window is flushed, and only
          // heartbeats follow. Without it a desk left open polled all evening.
          const leftMs = msUntilLiveWindowEnd(new Date());
          if (leftMs != null) {
            windowTimer = setTimeout(() => {
              windowTimer = undefined;
              if (closed) return;
              try {
                unsubscribe();
              } catch {
                /* a provider that throws on unsubscribe must not keep its timer */
              }
              unsubscribe = () => {};
              flush();
              if (flushTimer) clearInterval(flushTimer);
              flushTimer = undefined;
              // D-C7-2: tell the link at once, not at the next 25 s beat.
              streamingEnded = true;
              send("heartbeat", { at: new Date().toISOString(), provider: provider.id, streaming: false });
            }, leftMs);
          }
        } catch (e) {
          // The stream is NOT ended here. Ending it would drop the client onto
          // the `retry:` hint and reconnect it into the same refusal every 2–3
          // seconds; the heartbeat below keeps the pipe honest instead.
          //
          // WHAT THE CLIENT ACTUALLY DOES (N2 — this comment claimed the
          // opposite until the fix wave): it does NOT close the EventSource.
          // `lib/live/stream-link.ts` treats a named `error` frame as terminal
          // for the PHASE only — the strip locks to "Feed stopped — <this
          // message>" and every later heartbeat merely refreshes how old the
          // last frame is, without overwriting the verdict. The transport
          // stays open, and the request with it. It is closed by the desk
          // unmounting, by the tab going to the background, or by the
          // once-a-day 15:31 IST re-establish — and a NEW connection is the
          // only thing that clears the verdict. So this branch must assume the
          // heartbeat below runs for the life of the tab rather than until a
          // client hang-up that never comes; what makes that affordable is
          // that the refusal left NO subscription and NO flush timer behind
          // (both are created inside the `try` above), so the connection costs
          // one frame every 25 s and nothing else.
          send("error", {
            provider: provider.id,
            message: e instanceof Error ? e.message : "The quote provider refused to subscribe.",
          });
        }
      }

      beatTimer = setInterval(() => {
        send(
          "heartbeat",
          streamingEnded
            ? { at: new Date().toISOString(), provider: provider.id, streaming: false }
            : { at: new Date().toISOString(), provider: provider.id },
        );
      }, HEARTBEAT_MS);
    },

    cancel() {
      // The consumer dropped the stream: run the SAME teardown the abort path
      // runs — provider, both timers, and the abort listener — rather than a
      // second copy of it that can drift.
      shutdown();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      // Stops any intermediary from buffering the stream into one response.
      "X-Accel-Buffering": "no",
    },
  });
});
