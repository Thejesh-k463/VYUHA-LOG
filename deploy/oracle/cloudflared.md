# cloudflared on the Oracle VM — the origin lock (v5.0 W3a, lane D-OPS)

Owner ruling (origin lock): "Cloudflare Tunnel (Recommended)". Restated by its purpose (`01-ORIGIN-LOCK.md`, R2 §0):
app objects may sit in the store's zone when the owner creates them with his sign-in, each matches `app.vyuhalens.com`
only, and NO credential on the Oracle server can change the store's zone, Worker or DNS.
Owner on DNS: "That statement (never to touch that zone) is not a rule that is to make payment gateway website sensitive
data unaffected , do it when it is best point of time and update me i will approve and sign in when you want".
DNS / Cloudflare for vyuhalens.com: only with the owner's approval and his sign-in, never touching the store's own records (owner, docs/DECISIONS.md :11023 — quoted in full in RUNBOOK.md); the VM holds only the tunnel-run token, pasted by the owner.

## What exists, and who creates it

| Object | Where | Created by |
|---|---|---|
| Remotely-managed tunnel `vyuha-web` | owner's Cloudflare account (Zero Trust → Networks → Tunnels) | OWNER, his sign-in |
| Public hostname `app.vyuhalens.com` → `http://127.0.0.1:3000` (creates the proxied CNAME `app`) | same tunnel | OWNER |
| Cache Rule "bypass cache" for hostname `app.vyuhalens.com` | store zone → Caching → Cache Rules | OWNER |
| `cloudflared` service holding the run token | the VM, root-only config | OWNER runs `cloudflared service install <token>` over his own SSH session |

No session ever holds a Cloudflare credential. A session never runs `cloudflared service install`, never reads the
unit's token, never calls the Cloudflare API.

## Public hostname settings (owner, dashboard)
- Service: `HTTP` → `127.0.0.1:3000` (loopback; the app binds 127.0.0.1 only, `vyuha-web.service` `HOSTNAME=127.0.0.1`).
- Do NOT set `httpHostHeader` (dashboard: "HTTP Host Header" under Additional application settings → HTTP Settings).
  The app's proxy accepts exactly `Host: app.vyuhalens.com` (`VYUHA_PUBLIC_HOST`); rewriting the Host would let a
  loopback-Host request through, and `tests/deploy-oracle.test.ts` pins that this file and the RUNBOOK forbid it.
- No "No TLS Verify", no origin certificate: the edge ↔ cloudflared leg is encrypted independently of the zone SSL/TLS
  mode ("The connection between Cloudflare and `cloudflared` is encrypted independently of the zone SSL/TLS mode.",
  developers.cloudflare.com/tunnel/troubleshooting/https-origins/), and cloudflared → app is loopback HTTP inside the VM.

## The token
- "A remotely-managed tunnel only requires the tunnel token to run." / "Anyone with the token can run the tunnel."
  That it can do NOTHING else (no DNS edit, no zone or Worker change) is INFERRED, not stated by Cloudflare for the remote
  run token. So BEFORE it goes on the VM the OWNER runs `scripts/web-tunnel-token-check.mjs` (RUNBOOK step 5a). Any 2xx
  → "FALLBACK B": the token is not put on the VM; the origin lock switches to `01-ORIGIN-LOCK.md` option B.
- A leaked token lets someone run a second connector for `app.` and receive a share of its traffic (cookies included).
  After EVERY deploy the OWNER reads the connector count for `vyuha-web` in the dashboard (expected: 1 connector, the VM).
- Rotation (suspected leak, or yearly): dashboard → tunnel → Refresh token, tick "Also disconnect existing replicas"
  for a compromise; then the OWNER re-runs `cloudflared service install <new token>` on the VM (RUNBOOK step 5).

## Zone-wide settings that DO reach `app.` (R2-REVIEW revision 10)
"SSL mode irrelevant" is true. "Store zone settings irrelevant" is NOT: these zone-wide settings apply to the tunnel's
hostname too. The owner confirms each before go-live and after any change on the store side:
- WAF (managed rules, custom rules, rate limiting) — a store rule can block `app.` requests (e.g. POSTs to `/api/*`).
- Bot Fight Mode — challenges non-browser clients; it can block the leak probe and API `fetch` from the app's own pages.
- Always Use HTTPS — fine for `app.` (the app is HTTPS-only behind the edge); stays ON.
- HSTS (zone setting, with or without includeSubDomains / preload) — applies to `app.`; harmless while `app.` is HTTPS-only.
- Store Worker routes: the OWNER confirms no Worker route pattern covers `app.vyuhalens.com` (`*.vyuhalens.com/*` or
  `app.vyuhalens.com/*`). The store's `wrangler.main-production.json` holds no route pattern; the dashboard side is
  UNVERIFIED until the owner reads Workers Routes for the zone.
