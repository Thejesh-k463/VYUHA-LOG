# VYUHA web edition on Oracle Always Free — RUNBOOK (v5.0 W3a, lane D-OPS; used in W4)

Sources: R2-WEB-SHELL-DESIGN.md §3.3, §3.6, §6 (LIVE-DESK-RESEARCH/29-V500-BUILD), as overridden by R2-REVIEW.md
revisions 4, 6, 7, 10; `01-ORIGIN-LOCK.md`. Rulings served (verbatim):
- PLATFORM D99: "Confirm": per-tenant KEK from the host's KMS (OCI Vault first, re-pointed on a host move), DPAPI on
  Windows desktop, a gate scan blocks secrets in the tree. Rejected: app-level master key.
- D101: "30-day grace": deletion request → 30-day restorable grace → hard delete including replicas and backups, with a receipt.
- Origin lock (owner): "Cloudflare Tunnel (Recommended)".
- Owner on DNS: "That statement (never to touch that zone) is not a rule that is to make payment gateway website sensitive
  data unaffected , do it when it is best point of time and update me i will approve and sign in when you want".
- Owner R2 Q2: "Yes, full IP for 180 days (Recommended)".
- DNS / Cloudflare for vyuhalens.com: only with the owner's approval and his sign-in, never touching the store's own records (owner, docs/DECISIONS.md :11023, narrowing the earlier "never touch that zone": "That statement (never to touch that zone) is not a rule that is to make payment gateway website sensitive data unaffected , do it when it is best point of time and update me i will approve and sign in when you want"); the VM holds only the tunnel-run token, pasted by the owner.

**Running a script that needs the env files (SESSION).** Never `source`, `cat` or copy `web.env` / `replica.env`.
Run the script under systemd, which reads the files as root and hands them only to the child:
`sudo systemd-run --uid=vyuha --gid=vyuha --pipe --wait --working-directory=/opt/vyuha/app
-p EnvironmentFile=/etc/vyuha/web.env -p EnvironmentFile=/etc/vyuha/replica.env -p EnvironmentFile=/etc/vyuha/replica-target.env
-p "Environment=VYUHA_TENANT_ROOT=/var/lib/vyuha/tenants VYUHA_CONTROL_DB=/var/lib/vyuha/control/control.sqlite"
/usr/bin/node scripts/<script>.mjs <args>` — below, "(env run)" means exactly this. No script prints a secret value.

**Who does what.** Steps marked **OWNER** are done by the owner, signed in himself; a session never does them and never
sees their secrets. Every SECRET is pasted by the OWNER over his own SSH session into a 0600 root-owned file — never typed
into a session, never in this repo (`tests/secret-scan.test.ts` blocks a committed one). Steps marked SESSION are done by a
session over SSH after the owner approves the deploy. Stop a service by its unit (`systemctl stop <unit>`) — never kill by
process image name.

## 0. One-time setup in the owner's accounts (OWNER)
OCI Console, home region (Mumbai, else Hyderabad):
1. **OWNER** Identity → Compartment `vyuha` (optional) → Vault (DEFAULT, not virtual private) `vyuha-web` → Master
   encryption key `vyuha-tenant-kek`, AES-256, protection HSM.
2. **OWNER** Dynamic group `vyuha-web-vm`, rule `instance.id = '<instance OCID>'` — OR, to survive a rebuild without an
   edit, `instance.compartment.id = '<compartment OCID of vyuha>'` (only if NOTHING else runs in that compartment).
3. **OWNER** Policy: `Allow dynamic-group vyuha-web-vm to use keys in compartment vyuha where target.key.id = '<key OCID>'`
   (no `manage`).
4. **OWNER** Object Storage: bucket `vyuha-web-replicas`, PRIVATE, **Object Versioning: DISABLED** (R2-REVIEW rev. 4: with
   versioning on, a D101 prefix delete leaves prior versions — the replicas would survive "hard delete"). No
   retention rule, no replication policy, no pre-authenticated request.
5. **OWNER** IAM user `vyuha-replicas` whose only policy is `Allow user vyuha-replicas to manage objects in compartment vyuha
   where target.bucket.name = 'vyuha-web-replicas'` (plus `read buckets` on that bucket); create its Customer Secret Key.
   The pair is pasted by the OWNER in step 4 below; it is shown once by the Console.
6. **OWNER** Networking: the VM's NSG AND the subnet's default security list (rules are a UNION — the default list opens
   SSH 22 from 0.0.0.0/0 and ::/0): inbound SSH 22 from the owner's IP only, NOTHING else; egress open.
7. **OWNER** Give the session ONLY the non-secret values for `/etc/vyuha/web.env` (key OCID, crypto endpoint, region)
   and `/etc/vyuha/replica-target.env` (Object Storage namespace, region).
Cloudflare (owner's account, his sign-in) — see `cloudflared.md`:
8. **OWNER** Zero Trust → Tunnels → create remotely-managed tunnel `vyuha-web`; public hostname `app.vyuhalens.com` →
   `HTTP 127.0.0.1:3000`. Never set `httpHostHeader` ("HTTP Host Header"). Cache Rule "bypass cache" on hostname
   `app.vyuhalens.com`.
9. **OWNER** Confirm the zone-wide settings that DO reach `app.` (R2-REVIEW rev. 10): WAF, Bot Fight Mode,
   Always Use HTTPS, HSTS — and that NO store Worker route covers `app.` (`*.vyuhalens.com/*`). The zone SSL/TLS mode is irrelevant
   to a tunnel and is not touched.

## 1. VM (SESSION, owner approves)
Ubuntu 22.04/24.04 arm64 (Ampere A1). Node **22.17.0** (the version the app ships on) from nodejs.org's arm64 tarball,
checksum verified, at `/usr/bin/node`. `better-sqlite3` must be the **linux-arm64** build: build the standalone bundle ON
the VM (or in an arm64 container) — a Windows-built `node_modules` carries the win32 `.node` and fails at start (plan §5 R5).

## 2. User, directories, permissions (SESSION)
```
useradd --system --home /var/lib/vyuha --shell /usr/sbin/nologin vyuha
install -d -o root  -g root  -m 0755 /opt/vyuha
install -d -o root  -g vyuha -m 0750 /etc/vyuha
install -d -o vyuha -g vyuha -m 0700 /var/lib/vyuha /var/lib/vyuha/tenants /var/lib/vyuha/control \
                                     /var/lib/vyuha/litestream /var/lib/vyuha/leak-probe
```

## 3. Deploy the build (SESSION)
To `/opt/vyuha/app` (root-owned, read-only to `vyuha`):
- the Next standalone output (`server.js`, `.next/`, `node_modules/` with the arm64 `better-sqlite3`, `public/`, `package.json`);
- `drizzle/`, `drizzle-control/`, `vyuha.seed.sqlite`;
- `scripts/web-migrate-all.mjs` AND what it imports: `scripts/desktop-server.mjs` (its `migrateWithBackup`, library
  mode), `better-sqlite3` and `drizzle-orm/better-sqlite3/migrator` (control DB) from the bundle's `node_modules` — run
  by `ExecStartPre`; confirm both resolve from `/opt/vyuha/app` before the first start; plus `scripts/web-litestream-config.mjs`, `scripts/web-purge-replicas.mjs`,
  `scripts/web-leak-probe.mjs`, `scripts/web-kek-rewrap.mjs`;
- `deploy/oracle/litestream.yml.tmpl` (read by the app and the sync timer via `VYUHA_LITESTREAM_TEMPLATE`).
`deploy/` and these scripts are WEB-only; they never enter the desktop bundle (`scripts/bundle-allowlist.mjs`;
`tests/deploy-oracle.test.ts`).

## 4. Environment files
`/etc/vyuha/web.env` (0600 root:root — systemd reads it as root before dropping to `vyuha`):
- These files carry ONLY the names below. They must NEVER set `HOSTNAME`, `PORT`, `NODE_ENV`, `VYUHA_EDITION`,
  `VYUHA_KEK_SOURCE`, `VYUHA_REPLICAS` or `VYUHA_PUBLIC_HOST`: systemd lets `EnvironmentFile=` override `Environment=`,
  so a `HOSTNAME=` line here would rebind the app off loopback. ENFORCED, not just written: the unit's `ExecStartPre`
  runs `scripts/web-migrate-all.mjs --require-production`, which refuses — before opening any database, so the server
  never starts — unless `NODE_ENV=production`, `VYUHA_EDITION=web`, `VYUHA_KEK_SOURCE=oci-vault`,
  `VYUHA_REPLICAS=litestream-oci` and `HOSTNAME=127.0.0.1` reach it (a `NODE_ENV=development` +
  `VYUHA_KEK_SOURCE=env-dev-standin` pair would otherwise bring the env stand-in key back). Step 7's `ss -ltnp` check
  stays as the second look.
- SESSION writes the non-secret lines: `VYUHA_OCI_KMS_KEY_ID=<key OCID>`, `VYUHA_OCI_KMS_CRYPTO_ENDPOINT=<url>`,
  `VYUHA_OCI_REGION=<region>`.
- **OWNER** pastes each secret line himself, over his own SSH session (`sudoedit /etc/vyuha/web.env`):
  `VYUHA_TENANT_HEADER_KEY=<pasted by OWNER>`, `VYUHA_SESSION_KEY=<pasted by OWNER>`,
  `VYUHA_OIDC_CLIENT_SECRET=<pasted by OWNER>`, `VYUHA_STORE_SERVICE_TOKEN=<pasted by OWNER>`.
  Generate the two keys ON the VM by the owner: `openssl rand -base64 48`.
`/etc/vyuha/replica.env` (0600 root): **OWNER** pastes `LITESTREAM_ACCESS_KEY_ID=<pasted by OWNER>` and
`LITESTREAM_SECRET_ACCESS_KEY=<pasted by OWNER>` (step 0.5's pair). Read by BOTH `litestream.service` and
`vyuha-web.service` (the D101 prefix delete uses the same bucket-scoped key).
`/etc/vyuha/replica-target.env` (0600 root; NO secret): SESSION writes
`VYUHA_REPLICA_S3_ENDPOINT=https://<namespace>.compat.objectstorage.<region>.oraclecloud.com`,
`VYUHA_REPLICA_S3_REGION=<region>`, `VYUHA_REPLICA_BUCKET=vyuha-web-replicas`. Read by `vyuha-web.service` and, ALONE, by
`litestream-sync.service` — the config renderer needs only these, so the timer never receives a session, OIDC, store or
S3 secret.

## 5. Tunnel (OWNER)
5a. **OWNER**, on HIS machine, BEFORE the token goes on the VM (R2-REVIEW rev. 10 — the session writes the script, the
    owner runs it; the session never holds the token):
    `node scripts/web-tunnel-token-check.mjs --account <account id> --zone <zone id>` (token from the hidden prompt or
    `VYUHA_TUNNEL_TOKEN`). `RUN-ONLY (both refused)` → continue. `FALLBACK B` → STOP: the token is not put on the VM;
    switch to `01-ORIGIN-LOCK.md` option B. `INCONCLUSIVE` → re-run; never read as a pass.
5b. **OWNER**, over his own SSH session: install cloudflared (Cloudflare's arm64 .deb, checksum verified) and run
    `sudo cloudflared service install <token>`. The token lives only in that root-only unit.

## 6. Litestream (SESSION)
External Apache-2.0 binary from github.com/benbjohnson/litestream releases, linux-arm64, checksum verified, at
`/usr/local/bin/litestream` — never an npm dependency. Pin the 0.3.x release whose config shape
`litestream.yml.tmpl` uses; UNVERIFIED until W4: `litestream databases -config /run/litestream/litestream.yml` lists
every database.
- Render the first config (env run, adding the `VYUHA_LITESTREAM_TEMPLATE` / `VYUHA_LITESTREAM_CONFIG` values of
  `vyuha-web.service` with `-p Environment=`): `scripts/web-litestream-config.mjs`.
- Install `deploy/oracle/litestream.service` as `/etc/systemd/system/litestream.service`.
- Install the reload path unit and its service (text below; not separate files in the repo — R2 §6.3 names five files):
```
# /etc/systemd/system/litestream-reload.path
[Path]
PathChanged=/var/lib/vyuha/litestream/litestream.yml
[Install]
WantedBy=multi-user.target

# /etc/systemd/system/litestream-reload.service
[Service]
Type=oneshot
ExecStart=/bin/systemctl restart litestream.service
```
- Install the 5-minute sync timer, so a newly provisioned book is replicated without another lane calling the renderer:
```
# /etc/systemd/system/litestream-sync.service
[Service]
Type=oneshot
User=vyuha
WorkingDirectory=/opt/vyuha/app
EnvironmentFile=/etc/vyuha/replica-target.env
Environment=VYUHA_TENANT_ROOT=/var/lib/vyuha/tenants VYUHA_CONTROL_DB=/var/lib/vyuha/control/control.sqlite
Environment=VYUHA_LITESTREAM_TEMPLATE=/opt/vyuha/app/deploy/oracle/litestream.yml.tmpl
Environment=VYUHA_LITESTREAM_CONFIG=/var/lib/vyuha/litestream/litestream.yml
ExecStart=/usr/bin/node scripts/web-litestream-config.mjs

# /etc/systemd/system/litestream-sync.timer
[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
```
- `systemctl daemon-reload && systemctl enable --now litestream.service litestream-reload.path litestream-sync.timer`.
UNVERIFIED until W4: that `PathChanged=` fires on the renderer's tmp + rename (if not, use `PathModified=`), and that a
restart resumes the generation rather than re-uploading every book.
D101 order (R2-REVIEW rev. 4, run by the app's purge; re-runnable after a crash): drop the DB from the Litestream config +
restart, wait (`applied.sha256` equals the rendered config) → `forgetTenant` → the receipt's counts written (before any delete) → delete the tenant dir → delete the prefix
`t/<id>/` → receipt. Ops re-run of a half-done prefix delete (env run): `scripts/web-purge-replicas.mjs --tenant <id>`
(`--dry-run` lists without deleting).

## 7. Start and health (SESSION)
Install `deploy/oracle/vyuha-web.service`; `systemctl daemon-reload && systemctl enable --now vyuha-web.service`.
`ExecStartPre` checks the production posture (step 4), migrates the control DB (`VYUHA_CONTROL_DB` from
`VYUHA_CONTROL_MIGRATIONS_DIR`, i.e. the deployed `drizzle-control/`), then every tenant. Stop: the unit sets
`NEXT_MANUAL_SIG_HANDLE=1` because Next's standalone `start-server` otherwise exits 143 on SIGTERM at once, cutting off
the in-process scheduler mid-tick; with it set, the app's own SIGTERM handler awaits the scheduler's stop and exits.
`TimeoutStopSec=60` bounds that wait (systemd SIGKILLs after it). Health: `curl -s -o /dev/null -w "%{http_code}" -H "Host: app.vyuhalens.com"
http://127.0.0.1:3000/login` → 200. `ss -ltnp` shows 3000 on 127.0.0.1 ONLY.

## 8. Leak probe (after EVERY deploy)
- SESSION on the VM (env run — the minter reads `VYUHA_SESSION_KEY` from the child env, never from the session; add
  `-p Environment=VYUHA_SEED_TEMPLATE=/opt/vyuha/app/vyuha.seed.sqlite`): `scripts/web-leak-probe.mjs --mint-test-sessions` (two TEST tenants, iss `vyuha-leak-probe`; never a
  real tenant) — copy `/var/lib/vyuha/leak-probe/sessions.json` and the build's `.next/server/server-reference-manifest.json`
  to the probing machine.
- From the owner's machine, through Cloudflare: `node scripts/web-leak-probe.mjs --base https://app.vyuhalens.com
  --sessions sessions.json --action-manifest server-reference-manifest.json --vm-ip <public IP>` → must print
  `routes probed = N, cross-tenant reads = 0` and exit 0.
- Then on the VM (env run): `scripts/web-leak-probe.mjs --revoke-test-sessions`.
- **OWNER** reads the tunnel's connector count in the dashboard: exactly 1.

## 9. Rollback
**OWNER** disables the public hostname (or the tunnel) in the dashboard — the site is off at the edge. SESSION:
`systemctl stop vyuha-web.service` (unit-scoped), redeploy the previous build directory, start. Books are never rolled back
by a deploy; a schema rollback is a restore (step 11).

## 10. Incident
CERT-In: report within 6 hours (path and contacts: the privacy page / D-PRIV, W3b). Keep the access log (180 days, full IP
per owner R2 Q2). Suspected token leak → `cloudflared.md` "Rotation" with "Also disconnect existing replicas".

## 11. Restore drill (monthly, and after any Litestream upgrade)
`litestream restore -config /run/litestream/litestream.yml -o /tmp/drill/vyuha.sqlite /var/lib/vyuha/tenants/t/<id[0..1]>/<id>/vyuha.sqlite`
for one TEST tenant, then `sqlite3 /tmp/drill/vyuha.sqlite "PRAGMA quick_check"` → `ok`; delete `/tmp/drill`. The control DB
the same way (`/var/lib/vyuha/control/control.sqlite`).

## 12. Host rebuild or move (R2-REVIEW revision 6)
- **Rebuild on OCI: update the dynamic-group rule BEFORE start.** The rule in step 0.2 pins ONE instance OCID; a rebuilt VM
  has a new OCID and primes no tenant key (secrets unreadable, journal still open) until the **OWNER** edits the rule to the
  new OCID — or uses the `instance.compartment.id` form from step 0.2.
- **Move to another host / KMS (D99, excerpt — in full at the top of this file: "re-pointed on a host move")**: the re-wrap (`scripts/web-kek-rewrap.mjs`, lane D-KMS)
  runs ON THE OLD VM, BEFORE it is shut down, because only the old VM's instance principal can Decrypt under the old key.
  For that run the old VM holds the NEW host's KMS credential TEMPORARILY: the identity is a dedicated IAM user on the new
  host, `vyuha-rewrap`, whose only policy is `use keys` (Encrypt) on the new host's `vyuha-tenant-kek`. The **OWNER** creates
  it, pastes its API key over his own SSH session into a 0600 file on the old VM, the session runs the re-wrap, then the
  **OWNER** deletes the key file AND the IAM user's API key. Then the books, the re-wrapped key files and the control DB move;
  the old VM is shut down last.

## 13. Never
- Never set `httpHostHeader` on the tunnel's public hostname.
- Never open an inbound port other than SSH from the owner's IP; never bind the app to 0.0.0.0.
- Never paste a secret into a session, a commit, or this repo.
- Never enable Object Versioning on `vyuha-web-replicas`.
