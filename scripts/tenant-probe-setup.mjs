// v5.0 W1 (B-SPIKE) — prepares the build-level tenancy spike (design R1 §3.4(c)) for
// playwright.tenant.config.ts. Run AFTER `next build`, BEFORE playwright:
//
//   node scripts/tenant-probe-setup.mjs
//
// 1. wipes and recreates the probe root (tenantProbeRoot(): <os tmp>/vyuha-tenant-probe)
// 2. builds a clean seed template there (build-desktop step 4: tsx lib/db/migrate.ts then seed.ts, VYUHA_SEED_CLEAN=1)
// 3. copies .next/static and public into .next/standalone (build-desktop step 2; standalone omits
//    them, and the probe's client form needs its JS to hydrate)
// 4. provisions tenants A and B through the REAL storage port (FilePerTenantStorage.provision, which
//    also runs the web open hooks), and writes a tenant_probe_marker row into each book so the probes
//    can prove which file they read
// 5. copies the seed to <root>/desktop/vyuha.sqlite for the desktop-edition server
//
// Touches nothing in the repo except .next/standalone/{.next/static,public}. Never a dev server.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const TENANT_A = "aaaaaaaaaaaaaaaaaaaaaaaaaa";
export const TENANT_B = "bbbbbbbbbbbbbbbbbbbbbbbbbb";
export const tenantProbeRoot = () => path.join(os.tmpdir(), "vyuha-tenant-probe");

async function main() {
  const root = tenantProbeRoot();
  const standalone = path.join(repo, ".next", "standalone");
  if (!fs.existsSync(path.join(standalone, "server.js"))) {
    throw new Error(".next/standalone/server.js not found — run `npm run build` first.");
  }

  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });

  // 2. seed template — in a desktop env (no web variables), as build-desktop does.
  const seed = path.join(root, "vyuha.seed.sqlite");
  const seedEnv = { ...process.env, VYUHA_DB_PATH: seed, VYUHA_SEED_CLEAN: "1" };
  for (const k of ["VYUHA_EDITION", "VYUHA_TENANT_ROOT", "VYUHA_TENANT_HEADER_KEY", "VYUHA_TENANT_PROBE"]) delete seedEnv[k];
  execFileSync("npx", ["tsx", "lib/db/migrate.ts"], { cwd: repo, stdio: "inherit", shell: true, env: seedEnv });
  execFileSync("npx", ["tsx", "lib/db/seed.ts"], { cwd: repo, stdio: "inherit", shell: true, env: seedEnv });
  for (const s of ["-wal", "-shm"]) fs.rmSync(seed + s, { force: true });

  // 3. static assets for the standalone server.
  fs.cpSync(path.join(repo, ".next", "static"), path.join(standalone, ".next", "static"), { recursive: true });
  if (fs.existsSync(path.join(repo, "public"))) {
    fs.cpSync(path.join(repo, "public"), path.join(standalone, "public"), { recursive: true });
  }

  // 4. provision A and B through the port, in a child under tsx (it resolves the "@/" alias from
  //    ./tsconfig.json; tsx's tsImport API did not). Web env set BEFORE the TS graph loads lib/db.
  const provEnv = {
    ...process.env,
    VYUHA_EDITION: "web",
    VYUHA_TENANT_ROOT: root,
    VYUHA_TENANT_HEADER_KEY: "setup-only",
    VYUHA_SEED_TEMPLATE: seed,
  };
  execFileSync("npx", ["tsx", path.join(repo, "scripts", "tenant-probe-setup.mjs"), "--provision"], {
    cwd: repo,
    stdio: "inherit",
    shell: true,
    env: provEnv,
  });

  // 5. the desktop-edition server's book.
  fs.mkdirSync(path.join(root, "desktop"), { recursive: true });
  const desktopBook = path.join(root, "desktop", "vyuha.sqlite");
  fs.copyFileSync(seed, desktopBook);
  const { default: Database } = await import("better-sqlite3");
  const d = new Database(desktopBook, { fileMustExist: true });
  try {
    d.prepare("UPDATE settings SET onboarding_completed_at = ?").run(new Date().toISOString());
  } finally {
    d.close();
  }
  console.log(`[tenant-probe] ready: ${root}`);
}

/** Step 4, run under tsx by main(): the real FilePerTenantStorage.provision (open hooks included). */
async function provisionTenants() {
  const root = process.env.VYUHA_TENANT_ROOT;
  const seed = process.env.VYUHA_SEED_TEMPLATE;
  const port = await import(pathToFileURL(path.join(repo, "lib", "platform", "storage", "file-sqlite.ts")).href);
  const storage = new port.FilePerTenantStorage({ root, migrationsFolder: path.join(repo, "drizzle"), seedTemplate: seed });
  try {
    for (const id of [TENANT_A, TENANT_B]) {
      const h = storage.provision(id, { template: seed });
      h.sqlite.exec("CREATE TABLE IF NOT EXISTS tenant_probe_marker (tenant TEXT NOT NULL)");
      h.sqlite.prepare("DELETE FROM tenant_probe_marker").run();
      h.sqlite.prepare("INSERT INTO tenant_probe_marker (tenant) VALUES (?)").run(id);
      // the clean seed shows the first-run wizard over every page; the probes need none of it
      h.sqlite.prepare("UPDATE settings SET onboarding_completed_at = ?").run(new Date().toISOString());
      console.log(`[tenant-probe] provisioned ${id} -> ${path.relative(root, h.dbFile).split(path.sep).join("/")}`);
    }
  } finally {
    storage.closeAll();
  }
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  (process.argv.includes("--provision") ? provisionTenants() : main()).catch((e) => {
    console.error("[tenant-probe] setup FAILED:", e?.message ?? e);
    process.exit(1);
  });
}
