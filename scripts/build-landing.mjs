// Turn the landing page into ONE self-contained .html file.
//
//   node scripts/build-landing.mjs
//   → docs/sales/landing-page.standalone.html
//
//   node scripts/build-landing.mjs --sync-downloads
//   → rewrites the trial-download links IN THE SOURCE to package.json's version
//     (run it only AFTER the owner publishes that release — see below)
//
// Every <img src="../screenshots/x.png"> becomes an inline data: URI, so the
// output is a single file you can email, drop on any static host, or open from
// a USB stick with no broken images.
//
// It also REFUSES to build while the [[PLACEHOLDERS]] are unfilled — shipping a
// page whose buy button goes to wa.me/[[WA_NUMBER]] would lose every sale that
// clicked it.
//
// Trial downloads (v4.9.0 WEB-01). The page links straight to the GitHub release
// assets tauri-action uploads. Their names CARRY THE VERSION
// (`Vyuha_4.8.0_x64-setup.exe`, `Vyuha_4.8.0_aarch64.dmg`, `Vyuha_4.8.0_x64.dmg`;
// only the updater tarballs and latest.json are unversioned), so
// `releases/latest/download/<name>` would 404 the moment a newer release becomes
// "latest". The links therefore use the TAG-PINNED form
// `releases/download/v<ver>/<name>`, which keeps resolving after later releases.
// The deployed page is the SOURCE file (.github/workflows/pages.yml copies
// landing-page.html, never the standalone), so the links are literal hrefs in the
// source; this script derives the expected names from src-tauri/tauri.conf.json
// (productName, the updater endpoint's repo) + package.json (version) and the
// three release.yml targets, REFUSES a link that does not follow the pattern, and
// WARNS (does not refuse) when the links name an older version than package.json:
// between the version bump and the owner pressing Publish the new assets are a
// draft, so pointing the page at them early would 404 every download.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The three installers the release workflow builds (release.yml matrix: nsis, aarch64-apple-darwin, x86_64-apple-darwin). */
export const DOWNLOAD_KINDS = [
  { id: "windows", suffix: "x64-setup.exe", label: "Windows 10/11 (64-bit)" },
  { id: "mac-arm", suffix: "aarch64.dmg", label: "macOS — Apple silicon" },
  { id: "mac-intel", suffix: "x64.dmg", label: "macOS — Intel" },
];

/** Release-asset facts derived from the build config — never hand-written. */
export function releaseFacts(root = ROOT) {
  const tauri = JSON.parse(readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const endpoint = tauri?.plugins?.updater?.endpoints?.[0] ?? "";
  const m = endpoint.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\//);
  if (!m) throw new Error(`cannot derive the release repo from tauri.conf.json updater endpoint: ${endpoint}`);
  return { productName: tauri.productName, version: pkg.version, repo: m[1] };
}

/** The tag-pinned download URL of one installer for one version. */
export function downloadUrl(facts, version, suffix) {
  return `https://github.com/${facts.repo}/releases/download/v${version}/${facts.productName}_${version}_${suffix}`;
}

const LINK_RE = /https:\/\/github\.com\/([^/"'\s]+\/[^/"'\s]+)\/releases\/(latest\/download|download\/v([^/"'\s]+))\/([^"'\s<]+)/g;

/** Every release-asset link on the page, parsed. */
export function findDownloadLinks(html) {
  return [...html.matchAll(LINK_RE)].map((m) => ({
    url: m[0], repo: m[1], latest: m[2] === "latest/download", tag: m[3] ?? null, asset: m[4],
  }));
}

function cmpVersion(a, b) {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/**
 * Check the page's download links against the build config.
 * Returns { errors, warnings, linkVersion }: an error refuses the build, a warning does not.
 */
export function checkDownloads(html, facts) {
  const errors = [], warnings = [];
  const links = findDownloadLinks(html);
  if (!links.length) errors.push("no trial-download link to a GitHub release asset found");
  const versions = new Set();
  for (const l of links) {
    if (l.repo !== facts.repo) errors.push(`${l.url}: repo ${l.repo} is not the updater's ${facts.repo}`);
    if (l.latest) { errors.push(`${l.url}: releases/latest/download breaks on the next release (asset names carry the version) — pin the tag`); continue; }
    const kind = DOWNLOAD_KINDS.find((k) => l.asset === `${facts.productName}_${l.tag}_${k.suffix}`);
    if (!kind) errors.push(`${l.url}: ${l.asset} is not an asset name Tauri produces for v${l.tag}`);
    versions.add(l.tag);
  }
  if (versions.size > 1) errors.push(`download links name more than one version: ${[...versions].join(", ")}`);
  const linkVersion = versions.size === 1 ? [...versions][0] : null;
  if (linkVersion) {
    for (const k of DOWNLOAD_KINDS) {
      if (!html.includes(downloadUrl(facts, linkVersion, k.suffix))) errors.push(`no ${k.label} download (${facts.productName}_${linkVersion}_${k.suffix})`);
    }
    const c = cmpVersion(linkVersion, facts.version);
    if (c > 0) errors.push(`download links name v${linkVersion}, newer than package.json ${facts.version}`);
    if (c < 0) warnings.push(`download links name v${linkVersion}; package.json is ${facts.version}. After the owner PUBLISHES v${facts.version}, run: node scripts/build-landing.mjs --sync-downloads`);
  }
  return { errors, warnings, linkVersion };
}

/** Rewrite every download link to package.json's version. */
export function syncDownloads(html, facts) {
  return html.replace(LINK_RE, (url, repo, _kind, _tag, asset) => {
    const kind = DOWNLOAD_KINDS.find((k) => asset.endsWith(`_${k.suffix}`));
    return kind && repo === facts.repo ? downloadUrl(facts, facts.version, kind.suffix) : url;
  });
}

function main() {
  const root = ROOT;
  const src = path.join(root, "docs", "sales", "landing-page.html");
  const out = path.join(root, "docs", "sales", "landing-page.standalone.html");
  const facts = releaseFacts(root);

  let html = readFileSync(src, "utf8");

  if (process.argv.includes("--sync-downloads")) {
    const synced = syncDownloads(html, facts);
    writeFileSync(src, synced);
    console.log(`✓ download links in ${path.relative(root, src)} now name v${facts.version}`);
    html = synced;
  }

  const dl = checkDownloads(html, facts);
  if (dl.errors.length) {
    console.error("✗ Refusing to build — the trial-download links do not match the release assets:\n");
    for (const e of dl.errors) console.error(`    ${e}`);
    process.exit(1);
  }
  for (const w of dl.warnings) console.warn(`⚠ ${w}`);

  const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };

  let inlined = 0;
  let missing = [];
  html = html.replace(/src="((?:\.\.?\/)[^"]+\.(?:png|jpe?g|gif|webp|svg))"/gi, (m, rel) => {
    const abs = path.resolve(path.dirname(src), rel);
    if (!existsSync(abs)) { missing.push(rel); return m; }
    const mime = MIME[path.extname(abs).toLowerCase()] ?? "application/octet-stream";
    inlined++;
    return `src="data:${mime};base64,${readFileSync(abs).toString("base64")}"`;
  });

  const placeholders = [...new Set([...html.matchAll(/\[\[([A-Z_]+)\]\]/g)].map((m) => m[1]))];
  if (placeholders.length) {
    console.error("✗ Refusing to build — these placeholders are still unfilled in landing-page.html:\n");
    for (const p of placeholders) console.error(`    [[${p}]]`);
    console.error("\nFill them in the source file first (see the comment at the top of it), then re-run.");
    process.exit(1);
  }

  if (missing.length) {
    console.warn(`⚠ ${missing.length} image(s) not found and left as-is: ${missing.join(", ")}`);
  }

  writeFileSync(out, html);
  const kb = Math.round(Buffer.byteLength(html) / 1024);
  console.log(`✓ ${path.relative(root, out)}  —  ${inlined} image(s) inlined, ${kb} KB, downloads v${dl.linkVersion}`);
  console.log("  Single file: email it, host it anywhere, or open it offline.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
