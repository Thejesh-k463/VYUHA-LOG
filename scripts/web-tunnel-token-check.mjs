// v5.0 W3a (lane D-OPS) — the W4 tunnel-token powers check (R2 §6.1, R2-REVIEW revision 10).
//
// WRITTEN by a session, RUN by the OWNER on his own machine, BEFORE the token goes on the VM. The session never
// holds the token: this script reads it from the environment variable VYUHA_TUNNEL_TOKEN or, when that is unset, from a
// hidden prompt; it never takes it on the command line (shell history), never prints it, never writes it anywhere.
//
//   node scripts/web-tunnel-token-check.mjs --account <Cloudflare account id> --zone <zone id of vyuhalens.com>
//
// What it asks Cloudflare, with ONLY the tunnel-run token as the bearer credential:
//   GET https://api.cloudflare.com/client/v4/zones/<zone>/dns_records            (can it read / list DNS?)
//   GET https://api.cloudflare.com/client/v4/accounts/<account>/cfd_tunnel       (can it list tunnels?)
// Outcomes:
//   any 2xx           → prints "FALLBACK B" and exits 3: the token is more than a run token; do NOT put it on the VM;
//                        switch to 01-ORIGIN-LOCK option B (AOP + Origin CA + IP allowlist).
//   every answer 4xx  → prints "RUN-ONLY (both refused)" and exits 0: the purpose-restated ruling is believed to hold.
//   a network error or any 5xx → prints "INCONCLUSIVE" and exits 1: re-run; never read as a pass.
// The account and zone ids are not secrets (they appear in dashboard URLs).
import readline from "node:readline";

export const CF_API = "https://api.cloudflare.com/client/v4";

export function checkUrls(account, zone) {
  if (!/^[a-f0-9]{32}$/.test(account ?? "")) throw new Error("--account must be the 32-hex Cloudflare account id.");
  if (!/^[a-f0-9]{32}$/.test(zone ?? "")) throw new Error("--zone must be the 32-hex zone id of vyuhalens.com.");
  return [
    { name: "dns-list", url: `${CF_API}/zones/${zone}/dns_records?per_page=1` },
    { name: "tunnel-list", url: `${CF_API}/accounts/${account}/cfd_tunnel?per_page=1` },
  ];
}

/**
 * @param {{ token: string, urls: {name:string,url:string}[], fetchImpl: typeof fetch }} p
 * @returns {Promise<{ verdict: "FALLBACK B" | "RUN-ONLY" | "INCONCLUSIVE", exitCode: number, lines: string[] }>}
 */
export async function runTokenCheck(p) {
  const lines = [];
  let any2xx = false;
  let inconclusive = false;
  for (const u of p.urls) {
    let status = 0;
    try {
      const res = await p.fetchImpl(u.url, {
        method: "GET",
        headers: { authorization: `Bearer ${p.token}` },
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
      });
      status = res.status;
      await res.text().catch(() => "");
    } catch (e) {
      inconclusive = true;
      lines.push(`${u.name}: network error (${e?.name ?? "error"})`);
      continue;
    }
    lines.push(`${u.name}: HTTP ${status}`);
    if (status >= 200 && status < 300) any2xx = true;
    else if (status >= 500 || status < 400) inconclusive = true;
  }
  if (any2xx) return { verdict: "FALLBACK B", exitCode: 3, lines };
  if (inconclusive) return { verdict: "INCONCLUSIVE", exitCode: 1, lines };
  return { verdict: "RUN-ONLY", exitCode: 0, lines };
}

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = () => {}; // echo nothing while the owner pastes
    process.stdout.write(question);
    rl.question("", (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

const invokedAsCli = !!process.argv[1] && /web-tunnel-token-check\.mjs$/.test(process.argv[1].replace(/\\/g, "/"));
if (invokedAsCli) {
  const args = process.argv.slice(2);
  const opt = (n) => {
    const i = args.indexOf(n);
    return i >= 0 ? args[i + 1] : undefined;
  };
  Promise.resolve()
    .then(async () => {
      const urls = checkUrls(opt("--account"), opt("--zone"));
      const token = process.env.VYUHA_TUNNEL_TOKEN || (await promptHidden("Paste the tunnel token (not shown): "));
      if (!token) throw new Error("No token given.");
      const r = await runTokenCheck({ token, urls, fetchImpl: globalThis.fetch });
      for (const l of r.lines) console.log(l);
      console.log(r.verdict === "RUN-ONLY" ? "RUN-ONLY (both refused)" : r.verdict);
      process.exitCode = r.exitCode;
    })
    .catch((e) => {
      console.error(`INCONCLUSIVE: ${e?.message ?? e}`);
      process.exitCode = 1;
    });
}
