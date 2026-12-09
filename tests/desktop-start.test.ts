import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import pkg from "@/package.json";
import { proxy } from "@/proxy";

/**
 * v4.9.0 W1 B-START (UX-01 cold-start readiness + failure page, SE-06 single instance).
 *
 * The shell's readiness used to be a bare TCP connect to port 3000: any program on
 * the port "was" the journal, a failed sidecar spun the splash forever, and a second
 * launch loaded the first one's server. Now:
 *   - app/api/health/route.ts echoes the per-launch VYUHA_BOOT_TOKEN (no DB, no licence);
 *   - src-tauri/src/lib.rs is ready only on that echo, fails fast on an exited child,
 *     and shows loading/failed.html#port|timeout|exited;
 *   - the old TCP loop survives ONLY behind the rollback flag.
 * The Rust decision itself is unit-tested in lib.rs (`cargo test --lib`).
 *
 * Source-shape regexes use `\r?\n`: Windows CI checks files out CRLF.
 */

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const ROUTE = "app/api/health/route.ts";
const LIB_RS = "src-tauri/src/lib.rs";
const SPLASH = "src-tauri/loading/index.html";
const FAILED = "src-tauri/loading/failed.html";

/** Rust source without `//` line comments, so prose cannot satisfy or trip a scan. */
function rustCode(src: string): string {
  return src
    .split(/\r?\n/)
    .map((l) => l.replace(/(^|\s)\/\/.*$/, "$1")) // `"http://…"` keeps its `//`
    .join("\n");
}

/** The body of `fn <name>` (brace-matched), or null. */
function fnBody(src: string, name: string): string | null {
  const at = src.search(new RegExp(`fn\\s+${name}\\s*\\(`));
  if (at < 0) return null;
  const open = src.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(open, i + 1);
  }
  return null;
}

describe("/api/health — the shell's readiness probe", () => {
  const saved = process.env.VYUHA_BOOT_TOKEN;
  afterEach(() => {
    if (saved === undefined) delete process.env.VYUHA_BOOT_TOKEN;
    else process.env.VYUHA_BOOT_TOKEN = saved;
  });

  it("echoes the boot token with the app's identity and version", async () => {
    process.env.VYUHA_BOOT_TOKEN = "launch-7f3a";
    const { GET } = await import("@/app/api/health/route");
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ app: "vyuha", version: pkg.version, token: "launch-7f3a" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("reads the token per request (a later launch's token is the one echoed)", async () => {
    const { GET } = await import("@/app/api/health/route");
    process.env.VYUHA_BOOT_TOKEN = "second";
    expect((await GET().json()).token).toBe("second");
    delete process.env.VYUHA_BOOT_TOKEN;
    expect((await GET().json()).token).toBeNull();
  });

  it("is force-dynamic — a prerendered answer would bake in the build's (absent) token", async () => {
    const mod = await import("@/app/api/health/route");
    expect(mod.dynamic).toBe("force-dynamic");
  });

  it("imports nothing but next/server and package.json — no DB, no licence, no vault", () => {
    const imports = [...read(ROUTE).matchAll(/^\s*import\s[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
    expect(imports.sort()).toEqual(["@/package.json", "next/server"]);
    expect(read(ROUTE), "no dynamic import either").not.toMatch(/\bimport\(|\brequire\(/);
  });

  it("passes the proxy guard for the shell's own GET (Host 127.0.0.1:3000, no Sec-Fetch-Site)", () => {
    const req = new Request("http://127.0.0.1:3000/api/health", { headers: { host: "127.0.0.1:3000" } });
    expect(proxy(req)).toBeUndefined();
  });
});

describe("src-tauri/src/lib.rs — readiness, failure page, single instance", () => {
  const raw = read(LIB_RS);
  const code = rustCode(raw);

  it("no TcpStream::connect readiness outside the rollback flag's legacy_tcp_wait", () => {
    const hits = [...code.matchAll(/TcpStream::connect/g)];
    expect(hits, "exactly one TCP-connect readiness, the legacy one").toHaveLength(1);
    const legacy = fnBody(code, "legacy_tcp_wait");
    expect(legacy, "fn legacy_tcp_wait is gone").not.toBeNull();
    expect(legacy).toMatch(/TcpStream::connect/);
    // …and legacy_tcp_wait is reached only when the flag is set.
    const start = fnBody(code, "run_start")!;
    expect(start).toMatch(/if\s+std::env::var\(LEGACY_READY_FLAG\)[\s\S]*?legacy_tcp_wait\(handle\)/);
    expect([...code.matchAll(/legacy_tcp_wait\(/g)]).toHaveLength(2); // the fn + its one call
  });

  it("decides readiness from /api/health and the boot token handed to the sidecar", () => {
    expect(code).toMatch(/\/api\/health/);
    expect(fnBody(code, "spawn_sidecar")).toMatch(/\.env\("VYUHA_BOOT_TOKEN",\s*token\)/);
    expect(fnBody(code, "readiness")).toMatch(/h\.token\.as_deref\(\)\s*==\s*Some\(token\)/);
    expect(code).toMatch(/const READY_CEILING: Duration = Duration::from_secs\(180\);/);
    expect(code).toMatch(/TcpListener::bind\(\("127\.0\.0\.1",\s*PORT\)\)/);
    expect(code).toMatch(/const PORT: u16 = 3000;/);
  });

  it("registers tauri-plugin-single-instance FIRST, and Cargo.toml depends on it", () => {
    const plugins = [...code.matchAll(/\.plugin\(\s*([a-z_:]+)/g)].map((m) => m[1]);
    expect(plugins[0]).toBe("tauri_plugin_single_instance::init");
    expect(read("src-tauri/Cargo.toml")).toMatch(/^tauri-plugin-single-instance = "2"\r?$/m);
  });

  it("the failure reasons the shell sends are the ones failed.html renders", () => {
    const sent = [...code.matchAll(/FailReason::\w+ => "(\w+)"/g)].map((m) => m[1]).sort();
    expect(sent).toEqual(["exited", "port", "timeout"]);
    const page = read(FAILED);
    for (const r of sent) expect(page, `failed.html has no copy for #${r}`).toMatch(new RegExp(`\\b${r}: \\[`));
    expect(code).toMatch(/failed\.html#\{\}\|\{\}/);
    expect(page).toMatch(/invoke\("retry_start"\)/);
    expect(code).toMatch(/generate_handler!\[retry_start\]/);
    const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? "";
    expect(script).toMatch(/\.textContent = /);
    expect(script, "dynamic values must go through textContent").not.toMatch(/innerHTML|outerHTML|document\.write/);
  });
});

describe("splash and failure page — the mark is never a text glyph (AGENTS.md, Brand)", () => {
  it("neither page carries the Devanagari letter as text", () => {
    for (const f of [SPLASH, FAILED]) expect(read(f), f).not.toMatch(/[ऀ-ॿ]/);
  });

  it("the splash inlines the generated SVG master unchanged (drift guard vs make-logo.mjs)", () => {
    const master = read("public/brand/vyuha-mark.svg");
    const paths = [...master.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(0);
    const splash = read(SPLASH);
    for (const d of paths) expect(splash.includes(d), "a mark path drifted from the master").toBe(true);
  });
});

describe("scripts/desktop-server.mjs — every step line is timestamped", () => {
  it("stamps [vyuha] lines with elapsed ms since process start", () => {
    const src = read("scripts/desktop-server.mjs");
    expect(src).toMatch(/import \{ performance \} from "node:perf_hooks";/);
    expect(src).toMatch(/\[vyuha \+\$\{Math\.round\(performance\.now\(\)\)\}ms\]/);
    expect(src).toMatch(/for \(const level of \["log", "warn", "error"\]\)/);
  });
});
