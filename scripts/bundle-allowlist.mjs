/**
 * What a desktop bundle may contain — and nothing else.
 *
 * Why this exists: Next's standalone file tracer includes the WHOLE project for
 * any route whose code builds a path from `process.cwd()`. In v4.9.0 one new
 * route did, and the assembled bundle silently grew from about 190 MB to
 * 656 MB: it carried `release-packages/` (405 MB of earlier client packages),
 * every TypeScript source file, the tests and the docs. (.next/standalone also
 * held the developer's own `data/` folder — journal backups and trade
 * screenshots — which reached no bundle only because the script happened to
 * delete a folder of that name.) Nothing failed, nothing warned, and no test looked at
 * the bundle's contents — it was found on 2026-12-10 only because the
 * licence-hardening step refused a clear-text `lib/license.ts`.
 * next.config.ts excludes only release-packages/ from the trace (a broad list
 * was tried and stripped better-sqlite3); THIS list is what keeps the rest out
 * of desktop-dist, and what makes the next such leak a failed build.
 *
 * Pure (takes the file list), so tests/bundle-allowlist.test.ts pins it.
 */

/** Top-level entries scripts/build-desktop.mjs puts in desktop-dist. */
export const ALLOWED_TOP_LEVEL = Object.freeze([
  ".next", // the compiled server and static assets
  "node_modules", // traced runtime dependencies
  "node", // the bundled Node runtime
  "public",
  "drizzle", // migrations, run at every start-up
  "server.js",
  "package.json",
  "desktop-server.mjs",
  "rate-card-refresh.mjs",
  "vyuha.seed.sqlite", // the first-run template database
]);

/** File kinds that are never part of a shipped bundle, wherever they sit (third-party packages aside). */
const FORBIDDEN = [
  { re: /\.(ts|tsx)$/i, not: /\.d\.ts$/i, why: "TypeScript source" },
  { re: /\.(pem|key)$/i, why: "a key file" },
  { re: /\.jsonl$/i, why: "a ledger / log file" },
  { re: /\.(sqlite|db)(-wal|-shm)?$/i, allow: ["vyuha.seed.sqlite"], why: "a database (only the seed template ships)" },
];

/**
 * @param {string[]} files forward-slash paths relative to the bundle root, EVERY file (node_modules included)
 * @returns {string[]} problems; empty means the bundle holds only what it should
 */
export function bundleContentProblems(files) {
  const problems = [];
  const strangers = new Set();
  for (const rel of files) {
    const top = rel.split("/")[0];
    if (!ALLOWED_TOP_LEVEL.includes(top)) strangers.add(top);
  }
  for (const s of [...strangers].sort()) {
    const n = files.filter((f) => f === s || f.startsWith(`${s}/`)).length;
    problems.push(`unexpected top-level entry "${s}" (${n} file${n === 1 ? "" : "s"}) — not part of a desktop bundle`);
  }
  const perKind = new Map();
  for (const rel of files) {
    if (rel.split("/").includes("node_modules") || rel.startsWith("node/")) continue; // third-party trees ship as published
    for (const k of FORBIDDEN) {
      if (!k.re.test(rel)) continue;
      if (k.not && k.not.test(rel)) continue;
      if (k.allow && k.allow.includes(rel)) continue;
      const list = perKind.get(k.why) ?? [];
      list.push(rel);
      perKind.set(k.why, list);
    }
  }
  for (const [why, list] of perKind) {
    problems.push(`${list.length} file(s) that are ${why}: ${list.slice(0, 5).join(", ")}${list.length > 5 ? ", …" : ""}`);
  }
  return problems;
}
