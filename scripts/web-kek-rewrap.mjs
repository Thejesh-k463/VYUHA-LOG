// v5.0 W3a (lane D-KMS) — re-wrap every web tenant's DEK under the CURRENT OCI Vault key version
// (design R2 §3.4; review R2-REVIEW revision 6; PLATFORM D99, excerpt — in full at PLATFORM/DECISIONS.md:275-276: "OCI Vault first, re-pointed on a host move").
//
//   npx tsx scripts/web-kek-rewrap.mjs [--dry-run] [--to-env <file>]
//     VYUHA_TENANT_ROOT               required — <root>/t/<id[0..1]>/<id>/vault.key per tenant
//     VYUHA_OCI_KMS_CRYPTO_ENDPOINT   the Vault crypto endpoint the key files were wrapped under (the "from" side)
//     VYUHA_OCI_KMS_KEY_ID, VYUHA_OCI_AUTH, VYUHA_OCI_REGION (+ the api-key variables) — as in web.env
//     --to-env <file>                 HOST MOVE: a KEY=VALUE file naming the NEW host's Vault (endpoint, key id,
//                                     auth). Without it the target is the same Vault (rotation mode).
//
// Per tenant: KMS Decrypt (associated data {"tenant","v":"1"}) → Encrypt the SAME DEK under the target's current
// key version → write a temp file (flag wx, 0600) → atomic rename over vault.key → forget the cached entry
// (lib/platform/kek/oci-vault.ts `rewrapKeyFile`, unit-tested in tests/kek-oci-vault.test.ts). The DEK never
// changes, so every stored secret stays readable; a running web server's cached DEK stays CORRECT (only its
// keyVersionId label is stale until its next restart) — this separate process cannot and need not evict it.
//
// WHEN to run it:
//   Rotation   after the owner rotates the master key (Console → key → Rotate; R2 §3.6 step 5), on the web VM.
//   Host move  ON THE OLD VM, BEFORE it is shut down (R2-REVIEW rev. 6): the old VM's instance principal is the
//              only identity the old dynamic-group rule admits to Decrypt, so the script runs there holding the
//              NEW host's KMS credential temporarily (an API-key identity in --to-env, deleted afterwards).
//   Rebuilt VM (same host) primes NOTHING until the owner edits the dynamic-group rule to the new instance OCID
//              (or matches instance.compartment.id) — secrets read "unreadable", the journal stays open. Update the
//              rule BEFORE starting the rebuilt VM; no re-wrap is needed for that.
//
// Exit code 0 when every tenant re-wrapped (or had no key file), 1 when any failed (each failure is listed by tenant
// id and error code — never a key byte; the others are still re-wrapped). UNVERIFIED until W4: runs under tsx from a
// repo checkout on the VM (the standalone bundle carries no tsx); the live KMS REST shape (see oci-vault.ts header).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

function parseEnvFile(file) {
  const out = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#")) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}

export async function rewrapAll({ root, toEnv, dryRun = false, log = console.log }) {
  if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`VYUHA_TENANT_ROOT is not a directory: ${root}`);
  globalThis[Symbol.for("vyuha.desktop-server.library-only")] = true;
  const { tenantFiles } = await import(pathToFileURL(path.join(here, "web-migrate-all.mjs")).href);
  const oci = await import(pathToFileURL(path.join(here, "..", "lib", "platform", "kek", "oci-vault.ts")).href);
  const from = oci.kmsClientFromEnv(process.env);
  const to = toEnv ? oci.kmsClientFromEnv({ ...process.env, ...toEnv }) : from;
  const result = { rewrapped: 0, noKey: 0, failed: [] };
  for (const { id, file } of tenantFiles(root)) {
    const keyFile = path.join(path.dirname(file), "vault.key");
    if (!fs.existsSync(keyFile)) {
      result.noKey++;
      continue;
    }
    if (dryRun) {
      log(`would re-wrap ${id}`);
      continue;
    }
    try {
      const r = await oci.rewrapKeyFile(id, keyFile, from, to);
      result.rewrapped++;
      log(`re-wrapped ${id}: ${r.from} -> ${r.to}`);
    } catch (e) {
      result.failed.push({ id, code: oci.errorCode(e) });
      log(`FAILED ${id}: ${oci.errorCode(e)}`);
    }
  }
  return result;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log("npx tsx scripts/web-kek-rewrap.mjs [--dry-run] [--to-env <file>]  (see the header of this file)");
    process.exit(0);
  }
  const toIdx = args.indexOf("--to-env");
  const toEnv = toIdx >= 0 ? parseEnvFile(args[toIdx + 1]) : undefined;
  rewrapAll({ root: process.env.VYUHA_TENANT_ROOT, toEnv, dryRun: args.includes("--dry-run") }).then(
    (r) => {
      console.log(`re-wrapped ${r.rewrapped}, no key file ${r.noKey}, failed ${r.failed.length}`);
      process.exit(r.failed.length ? 1 : 0);
    },
    (e) => {
      console.error(`web-kek-rewrap: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    },
  );
}
