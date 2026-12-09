// Vyuha desktop shell.
//
// The app is a full-stack Next.js server (server components + actions + better-sqlite3),
// so it cannot be a static export. Instead we run the Next standalone server as a Node
// sidecar bound to 127.0.0.1, wait for it, then point the webview at it. The per-user
// SQLite database lives in the OS app-data dir (seeded from the bundled template on first
// run by `desktop-server.mjs`).
//
// Start-up (v4.9.0 W1 UX-01 / SE-06):
//   * one instance only — a second launch focuses the first window and spawns nothing;
//   * the port is checked BEFORE the spawn: taken by our own orphan (same app, same
//     version on /api/health) → navigate to it; taken by anything else → failure page;
//   * readiness = HTTP 200 from /api/health echoing the per-launch VYUHA_BOOT_TOKEN, so a
//     foreign program on the port can never be mistaken for the journal;
//   * an exited child fails fast, and READY_CEILING turns an endless spin into a page
//     with the reason, the sidecar.log path and a Retry button (loading/failed.html).
// The pre-v4.9.0 TCP poll survives behind LEGACY_READY_FLAG as a rollback.
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WindowEvent};

struct ServerProcess(Mutex<Option<Child>>);

/// Kept at 3000: the origin scopes every `vyuha-*` localStorage key, and the
/// proxy's Host allow-list is written for it. Also stated in desktop-server.mjs.
const PORT: u16 = 3000;

/// How long a cold start may take before the failure page. A first launch after
/// install is slowed by Defender scanning node.exe and the bundle (measured 85 s
/// first vs 16 s relaunch), so the ceiling sits well above the worst seen.
const READY_CEILING: Duration = Duration::from_secs(180);

/// Poll interval for the health probe. Loopback; the probe itself is cheap.
const POLL_EVERY: Duration = Duration::from_millis(100);

/// Per-request timeout of the health probe.
const PROBE_TIMEOUT: Duration = Duration::from_secs(2);

/// `VYUHA_LEGACY_TCP_READY=1` restores the pre-v4.9.0 readiness (a bare TCP
/// connect, 60 s, no failure page). Rollback only.
const LEGACY_READY_FLAG: &str = "VYUHA_LEGACY_TCP_READY";

/// Set while a start sequence runs, so a double-clicked Retry spawns one sidecar.
static STARTING: AtomicBool = AtomicBool::new(false);

/// What `/api/health` answers (app/api/health/route.ts).
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
struct Health {
    app: String,
    version: String,
    #[serde(default)]
    token: Option<String>,
}

/// Why the start failed — the `#reason` of loading/failed.html.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FailReason {
    /// The port is held by something that is not this version of the journal.
    Port,
    /// No ready answer within READY_CEILING.
    Timeout,
    /// The sidecar exited (or could not be started at all).
    Exited,
}

impl FailReason {
    fn as_str(self) -> &'static str {
        match self {
            FailReason::Port => "port",
            FailReason::Timeout => "timeout",
            FailReason::Exited => "exited",
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Readiness {
    Ready,
    Waiting,
    Failed(FailReason),
}

/// What to do when the port is already taken before we spawn.
#[derive(Debug, PartialEq, Eq)]
enum TakenPort {
    /// Our own server from an earlier launch (a crashed shell left it): use it.
    OurOrphan,
    /// Anything else: never navigate to it.
    Foreign,
}

/// A health answer counts only when it is a 200 whose body is the journal's.
fn parse_health(status: u16, body: &str) -> Option<Health> {
    if status != 200 {
        return None;
    }
    serde_json::from_str::<Health>(body)
        .ok()
        .filter(|h| h.app == "vyuha")
}

/// The readiness decision, pure. An exited child fails first (its port may still
/// be answering from someone else); a health answer is ready only with OUR token.
fn readiness(
    child_exited: bool,
    health: Option<&Health>,
    token: &str,
    elapsed: Duration,
    ceiling: Duration,
) -> Readiness {
    if child_exited {
        return Readiness::Failed(FailReason::Exited);
    }
    if health.is_some_and(|h| h.token.as_deref() == Some(token)) {
        return Readiness::Ready;
    }
    if elapsed >= ceiling {
        Readiness::Failed(FailReason::Timeout)
    } else {
        Readiness::Waiting
    }
}

/// The taken-port decision, pure. Its token is necessarily not ours (we have not
/// spawned yet), so identity is app + version.
fn taken_port(health: Option<&Health>, our_version: &str) -> TakenPort {
    match health {
        Some(h) if h.version == our_version => TakenPort::OurOrphan,
        _ => TakenPort::Foreign,
    }
}

/// A per-launch token from std only: a randomly keyed hasher over time and pid.
fn boot_token() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut out = String::new();
    for salt in 0u8..2 {
        let mut h = RandomState::new().build_hasher();
        h.write_u128(nanos);
        h.write_u32(std::process::id());
        h.write_u8(salt);
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

/// The signed revocation list. Fetched in the SAME launch task as the version
/// check, so this adds no new host, no new call pattern and no new timing
/// signal — but deliberately NOT from `releases/latest/download/`.
///
/// `latest` re-points at every new app release, so a list uploaded to v2.99.91
/// would 404 the moment v2.99.92 shipped without someone remembering to
/// re-upload it — a revocation silently un-revoking itself, with nothing on
/// screen to show for it. A dedicated, permanent `revocations` release holds
/// exactly one asset that app releases cannot disturb, and publishing is one
/// `--clobber` upload to a tag that never moves.
///
/// That release MUST be marked PRERELEASE, and the reverse hazard is why:
/// GitHub resolves "latest release" across EVERY tag by creation date, so a
/// plain one steals `releases/latest` from the app — and
/// `plugins.updater.endpoints` in tauri.conf.json points at
/// `releases/latest/download/latest.json`, which then 404s and silently kills
/// auto-update everywhere. Happened for real on 2026-08-12. The flag does not
/// affect the direct URL below. See docs/owner/LICENSE_OPERATIONS.md §4.
const REVOCATIONS_URL: &str =
    "https://github.com/Thejesh-k463/VYUHA-LOG/releases/download/revocations/revocations.json";

/// Download the signed revocation list and cache it beside the database.
///
/// PULL ONLY. There is no request body, no identifier in the URL and no
/// header carrying anything about this install — the app fetches a small
/// public file the way a browser fetches a certificate revocation list. That
/// is what lets every "your data never leaves this machine" claim stay true
/// while still giving the vendor a way to withdraw a refunded or leaked key.
///
/// Verification happens on the OTHER side of the wall: this writes bytes, and
/// lib/revocation.ts checks the vendor's Ed25519 signature before believing a
/// single entry. So a corrupted download, a captive-portal login page, or a
/// hostile proxy substituting a file are all inert here — the worst case is a
/// cached blob the TypeScript side refuses.
///
/// Silent on every failure, by design: offline is the normal state of an
/// offline-first journal, and a dialog about a licence list the user never
/// asked about would be both alarming and useless.
async fn fetch_revocation_list(data_dir: std::path::PathBuf) {
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[vyuha] revocation client unavailable: {e}");
            return;
        }
    };
    let body = match client.get(REVOCATIONS_URL).send().await {
        Ok(r) if r.status().is_success() => match r.text().await {
            Ok(t) => t,
            Err(e) => {
                eprintln!("[vyuha] revocation list unreadable: {e}");
                return;
            }
        },
        // A 404 is the normal state when nothing has ever been revoked.
        Ok(r) => {
            eprintln!("[vyuha] revocation list not published ({})", r.status());
            return;
        }
        Err(e) => {
            eprintln!("[vyuha] revocation check skipped: {e}");
            return;
        }
    };
    // Cheap sanity gate so a proxy's HTML error page never lands in the cache
    // and never replaces a good list already there.
    if !body.trim_start().starts_with('{') || !body.contains("vyuhaRevocations") {
        eprintln!("[vyuha] revocation list did not look like one; ignored");
        return;
    }
    // Write via a temp file + rename so a half-written download can never be
    // read as a truncated list by the sidecar starting up alongside us.
    let final_path = data_dir.join("revocations.json");
    let tmp_path = data_dir.join("revocations.json.part");
    if std::fs::write(&tmp_path, body.as_bytes()).is_ok() {
        let _ = std::fs::rename(&tmp_path, &final_path);
    }
}

/// Startup update check (runs in the background; never blocks the journal).
/// The webview navigates away to the local Next server, so Tauri IPC is not
/// available to the web app — the whole flow stays in Rust with native dialogs.
/// Endpoint = the latest PUBLISHED GitHub release's latest.json (drafts don't count).
fn check_for_updates(handle: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
        use tauri_plugin_updater::UpdaterExt;

        // Same task, same host, same launch. Runs BEFORE the update prompt so
        // a user who sits on the dialog still gets the list cached.
        if let Ok(dir) = handle.path().app_data_dir() {
            fetch_revocation_list(dir).await;
        }

        let updater = match handle.updater() {
            Ok(u) => u,
            Err(e) => {
                eprintln!("[vyuha] updater unavailable: {e}");
                return;
            }
        };
        // Offline or endpoint unreachable → silently skip (offline-first app).
        let update = match updater.check().await {
            Ok(Some(u)) => u,
            Ok(None) => return,
            Err(e) => {
                eprintln!("[vyuha] update check skipped: {e}");
                return;
            }
        };

        let version = update.version.clone();
        let confirmed = handle
            .dialog()
            .message(format!(
                "Vyuha {version} is available (you have {}).\n\nDownload and install now? \
                 Your journal data is kept — a backup is taken automatically before any \
                 database migration.",
                handle.package_info().version
            ))
            .title("Update available")
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Update now".into(),
                "Later".into(),
            ))
            .blocking_show();
        if !confirmed {
            return;
        }

        // Stop the sidecar BEFORE the installer runs. The NSIS installer must
        // overwrite server\node\node.exe, and Windows refuses to write an image
        // that is mapped into a live process; the generated installer kills
        // vyuha.exe but knows nothing about its node child. An orphaned node.exe
        // is exactly what produced "Error opening file for writing: …\node.exe"
        // on a reinstall (2026-08-15). The window is going away anyway.
        stop_sidecar(&handle);
        match update.download_and_install(|_, _| {}, || {}).await {
            // On Windows the installer takes over and the app exits by itself;
            // restart() is the cross-platform fallback for other targets.
            Ok(()) => handle.restart(),
            Err(e) => {
                handle
                    .dialog()
                    .message(format!(
                        "The update could not be installed automatically ({e}). \
                         Please download the latest installer from the releases page."
                    ))
                    .title("Update failed")
                    .blocking_show();
            }
        }
    });
}

/// Open `<data_dir>/logs/sidecar.log` in append mode (creating the directory and file
/// as needed). Returns None on any failure so the caller can fall back to a null stdio
/// instead of refusing to start the server over a log file.
fn open_sidecar_log(data_dir: &std::path::Path) -> Option<std::fs::File> {
    let logs = data_dir.join("logs");
    std::fs::create_dir_all(&logs).ok()?;
    std::fs::OpenOptions::new()
        .append(true)
        .create(true)
        .open(logs.join("sidecar.log"))
        .ok()
}

/// Kill the Node sidecar and REAP it. Idempotent: the first caller takes the
/// child out of the mutex, later callers find None and return.
///
/// `wait()` after `kill()` matters: without it the process object may still
/// be closing when the caller proceeds — the updater launching the installer,
/// or the shell exiting — and node.exe's image stays mapped for a beat, which
/// is enough for NSIS to fail to open the file for writing. Killing without
/// waiting also leaves a zombie handle on Windows until the parent exits.
///
/// Called from three places, because a sidecar left running after vyuha.exe
/// is gone is what caused the reinstall lock error of 2026-08-15:
///   * WindowEvent::Destroyed — the normal close path,
///   * RunEvent::ExitRequested / RunEvent::Exit — every other way the app
///     leaves the run loop (app.exit(), OS shutdown, an exit with no window),
///   * before update.download_and_install — so the installer can overwrite
///     node.exe (handle.restart() bypasses the run loop entirely).
fn stop_sidecar(handle: &tauri::AppHandle) {
    let Some(state) = handle.try_state::<ServerProcess>() else {
        return;
    };
    let child = match state.0.lock() {
        Ok(mut guard) => guard.take(),
        // A poisoned lock still holds the child; take it anyway.
        Err(poisoned) => poisoned.into_inner().take(),
    };
    if let Some(mut child) = child {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// The app's own page under the webview's local origin (frontendDist = loading/).
/// Tauri 2 serves it at http://tauri.localhost on Windows, tauri://localhost elsewhere.
fn local_page(page: &str) -> String {
    if cfg!(any(windows, target_os = "android")) {
        format!("http://tauri.localhost/{page}")
    } else {
        format!("tauri://localhost/{page}")
    }
}

/// Navigate the main window. `navigate` with an absolute URL, not an eval of
/// `location.replace`, so a decision taken before the splash has loaded is not lost.
fn navigate_main(handle: &AppHandle, url: String) {
    let h = handle.clone();
    let _ = handle.run_on_main_thread(move || {
        if let (Some(win), Ok(parsed)) = (h.get_webview_window("main"), url.parse::<tauri::Url>()) {
            let _ = win.navigate(parsed);
        }
    });
}

fn sidecar_log_path(data_dir: &std::path::Path) -> std::path::PathBuf {
    data_dir.join("logs").join("sidecar.log")
}

/// Show loading/failed.html: `#<reason>|<url-encoded sidecar.log path>`.
fn show_failure(handle: &AppHandle, reason: FailReason, data_dir: &std::path::Path) {
    let log = sidecar_log_path(data_dir).display().to_string();
    eprintln!("[vyuha] start failed ({}); see {log}", reason.as_str());
    navigate_main(
        handle,
        local_page(&format!("failed.html#{}|{}", reason.as_str(), percent_encode(&log))),
    );
}

/// RFC 3986 unreserved characters pass; every other byte is %XX. Enough for a path.
fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Is 127.0.0.1:PORT free? The listener is dropped at once; the sidecar binds next.
fn port_free() -> bool {
    TcpListener::bind(("127.0.0.1", PORT)).is_ok()
}

fn probe_client() -> Option<reqwest::Client> {
    reqwest::Client::builder()
        // A system proxy must never intercept a loopback probe.
        .no_proxy()
        .timeout(PROBE_TIMEOUT)
        .build()
        .ok()
}

/// One GET of /api/health (Host 127.0.0.1:PORT, no Sec-Fetch-Site — passes proxy.ts).
fn probe_health(client: &reqwest::Client) -> Option<Health> {
    tauri::async_runtime::block_on(async {
        let r = client
            .get(format!("http://127.0.0.1:{PORT}/api/health"))
            .send()
            .await
            .ok()?;
        let status = r.status().as_u16();
        let body = r.text().await.ok()?;
        parse_health(status, &body)
    })
}

/// Spawn the Node sidecar with the boot token and park it in ServerProcess.
fn spawn_sidecar(handle: &AppHandle, data_dir: &std::path::Path, token: &str) -> Result<(), String> {
    let server_dir = handle
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("server");
    let entry = server_dir.join("desktop-server.mjs");
    // Prefer the Node runtime bundled with the installer (zero-dependency
    // distribution); fall back to system `node` for older bundles.
    let bundled_node = server_dir
        .join("node")
        .join(if cfg!(windows) { "node.exe" } else { "node" });
    let node_cmd: std::path::PathBuf = if bundled_node.exists() {
        bundled_node
    } else {
        std::path::PathBuf::from("node")
    };
    let mut cmd = Command::new(&node_cmd);
    cmd.arg(&entry)
        .current_dir(&server_dir)
        .env("VYUHA_DATA_DIR", data_dir)
        .env("VYUHA_BOOT_TOKEN", token)
        .env("PORT", PORT.to_string())
        .env("HOSTNAME", "127.0.0.1");
    // The sidecar's stdout/stderr go to <data_dir>/logs/sidecar.log rather than
    // being inherited: on Windows this shell is a GUI-subsystem exe with no console,
    // and node.exe is a console-subsystem exe, so an inherited-stdio spawn makes
    // Windows allocate a brand-new console — the stray terminal window that sat in
    // the taskbar next to the Vyuha icon. CREATE_NO_WINDOW (below) suppresses that
    // console, which also detaches the child's stdio, so the `[vyuha]` server logs
    // would otherwise vanish; the file keeps them readable. Nothing reads the child's
    // stdout for readiness — the /api/health probe does that — so redirecting is safe.
    // Done on every platform (harmless off Windows, and one place to look for logs).
    // A log that cannot be opened must never stop the journal from starting.
    let (out, err) = match open_sidecar_log(data_dir) {
        Some(f) => match f.try_clone() {
            Ok(f2) => (Stdio::from(f), Stdio::from(f2)),
            Err(_) => (Stdio::from(f), Stdio::null()),
        },
        None => (Stdio::null(), Stdio::null()),
    };
    cmd.stdin(Stdio::null()).stdout(out).stderr(err);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: the child gets no console window of its own.
        cmd.creation_flags(0x0800_0000);
    }
    let child = cmd.spawn().map_err(|e| {
        format!(
            "Failed to start the Vyuha server via {} ({e}). Is Node.js installed and on PATH?",
            node_cmd.display()
        )
    })?;
    if let Some(state) = handle.try_state::<ServerProcess>() {
        match state.0.lock() {
            Ok(mut g) => {
                g.replace(child);
            }
            Err(p) => {
                p.into_inner().replace(child);
            }
        }
    }
    Ok(())
}

/// Append one line to sidecar.log (the failure page points the user there).
fn log_line(data_dir: &std::path::Path, line: &str) {
    use std::io::Write;
    if let Some(mut f) = open_sidecar_log(data_dir) {
        let _ = writeln!(f, "{line}");
    }
}

/// Has our child exited? `None` = the slot is empty: stop_sidecar took it because
/// the app is closing, so the waiter must leave quietly.
fn child_exited(handle: &AppHandle) -> Option<bool> {
    let state = handle.try_state::<ServerProcess>()?;
    let mut guard = match state.0.lock() {
        Ok(g) => g,
        Err(p) => p.into_inner(),
    };
    let child = guard.as_mut()?;
    // Lock held only for try_wait — never across the sleep.
    Some(matches!(child.try_wait(), Ok(Some(_))))
}

/// The whole start sequence, on its own thread: setup and Retry both call it.
fn start_server(handle: AppHandle) {
    if STARTING.swap(true, Ordering::SeqCst) {
        return; // a start is already running (double-clicked Retry)
    }
    std::thread::spawn(move || {
        run_start(&handle);
        STARTING.store(false, Ordering::SeqCst);
    });
}

fn run_start(handle: &AppHandle) {
    let Ok(data_dir) = handle.path().app_data_dir() else {
        eprintln!("[vyuha] no app-data dir; cannot start the journal");
        return;
    };
    std::fs::create_dir_all(&data_dir).ok();
    let token = boot_token();

    if std::env::var(LEGACY_READY_FLAG).as_deref() == Ok("1") {
        if let Err(e) = spawn_sidecar(handle, &data_dir, &token) {
            log_line(&data_dir, &format!("[vyuha-shell] {e}"));
            return;
        }
        legacy_tcp_wait(handle);
        return;
    }

    let Some(client) = probe_client() else {
        log_line(&data_dir, "[vyuha-shell] health probe client unavailable");
        show_failure(handle, FailReason::Exited, &data_dir);
        return;
    };

    if !port_free() {
        let our_version = handle.package_info().version.to_string();
        match taken_port(probe_health(&client).as_ref(), &our_version) {
            TakenPort::OurOrphan => {
                log_line(&data_dir, "[vyuha-shell] port taken by our own server; reusing it");
                navigate_main(handle, format!("http://127.0.0.1:{PORT}"));
            }
            TakenPort::Foreign => {
                log_line(
                    &data_dir,
                    &format!("[vyuha-shell] port {PORT} is held by another program; not starting"),
                );
                show_failure(handle, FailReason::Port, &data_dir);
            }
        }
        return;
    }

    if let Err(e) = spawn_sidecar(handle, &data_dir, &token) {
        log_line(&data_dir, &format!("[vyuha-shell] {e}"));
        show_failure(handle, FailReason::Exited, &data_dir);
        return;
    }

    let started = Instant::now();
    loop {
        let Some(exited) = child_exited(handle) else {
            return; // shutting down
        };
        // Skip the probe once the child is gone: the port may belong to someone else.
        let health = if exited { None } else { probe_health(&client) };
        match readiness(exited, health.as_ref(), &token, started.elapsed(), READY_CEILING) {
            Readiness::Ready => {
                navigate_main(handle, format!("http://127.0.0.1:{PORT}"));
                return;
            }
            Readiness::Failed(reason) => {
                if reason == FailReason::Timeout {
                    // Never leave a half-started server behind the failure page.
                    stop_sidecar(handle);
                }
                show_failure(handle, reason, &data_dir);
                return;
            }
            Readiness::Waiting => std::thread::sleep(POLL_EVERY),
        }
    }
}

/// ROLLBACK ONLY (LEGACY_READY_FLAG): the pre-v4.9.0 readiness, unchanged — a bare
/// TCP connect for 60 s, then a navigate; no identity check, no failure page.
fn legacy_tcp_wait(handle: &AppHandle) {
    let mut ready = false;
    // 1200 x 50ms keeps the same 60s ceiling the 240 x 250ms loop had.
    for _ in 0..1200 {
        if TcpStream::connect(("127.0.0.1", PORT)).is_ok() {
            ready = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    if ready {
        navigate_main(handle, format!("http://127.0.0.1:{PORT}"));
    } else {
        eprintln!("[vyuha] server did not become ready on port {PORT}");
    }
}

/// Retry from loading/failed.html: stop whatever is left, run the start again.
#[tauri::command]
fn retry_start(app: AppHandle) {
    stop_sidecar(&app);
    start_server(app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // FIRST, so a second launch is caught before any other plugin or the
        // setup hook runs: it focuses the first window and spawns nothing.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(ServerProcess(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![retry_start])
        .setup(|app| {
            check_for_updates(app.handle().clone());
            start_server(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Stop the Node sidecar when the window is closed.
            if matches!(event, WindowEvent::Destroyed) {
                stop_sidecar(window.app_handle());
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Vyuha")
        .run(|handle, event| {
            // The window-destroy handler above is not the only way out of the
            // run loop: app.exit(), a Windows shutdown/logoff, or an exit while
            // no window exists all bypass it and used to leave node.exe running
            // as an orphan — which then held the file lock that broke the next
            // reinstall (2026-08-15). Catch both exit events; stop_sidecar is
            // idempotent, so double-calling is free.
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                stop_sidecar(handle);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "ours-0123456789abcdef";
    const SOON: Duration = Duration::from_secs(1);

    fn health(token: Option<&str>, version: &str) -> Health {
        Health { app: "vyuha".into(), version: version.into(), token: token.map(Into::into) }
    }

    #[test]
    fn a_200_with_our_token_is_ready() {
        let h = health(Some(TOKEN), "4.8.0");
        assert_eq!(readiness(false, Some(&h), TOKEN, SOON, READY_CEILING), Readiness::Ready);
    }

    #[test]
    fn a_200_with_a_foreign_token_is_not_ready() {
        let h = health(Some("someone-else"), "4.8.0");
        assert_eq!(readiness(false, Some(&h), TOKEN, SOON, READY_CEILING), Readiness::Waiting);
        let none = health(None, "4.8.0");
        assert_eq!(readiness(false, Some(&none), TOKEN, SOON, READY_CEILING), Readiness::Waiting);
    }

    #[test]
    fn an_exited_child_fails_fast_even_if_the_port_answers() {
        let h = health(Some(TOKEN), "4.8.0");
        assert_eq!(
            readiness(true, Some(&h), TOKEN, SOON, READY_CEILING),
            Readiness::Failed(FailReason::Exited)
        );
        assert_eq!(readiness(true, None, TOKEN, SOON, READY_CEILING), Readiness::Failed(FailReason::Exited));
    }

    #[test]
    fn no_answer_past_the_ceiling_is_a_timeout() {
        assert_eq!(readiness(false, None, TOKEN, SOON, READY_CEILING), Readiness::Waiting);
        assert_eq!(
            readiness(false, None, TOKEN, READY_CEILING, READY_CEILING),
            Readiness::Failed(FailReason::Timeout)
        );
        assert_eq!(READY_CEILING, Duration::from_secs(180));
    }

    #[test]
    fn health_counts_only_as_a_200_from_the_journal() {
        let body = r#"{"app":"vyuha","version":"4.8.0","token":"t"}"#;
        assert_eq!(parse_health(200, body), Some(health(Some("t"), "4.8.0")));
        assert_eq!(parse_health(503, body), None);
        assert_eq!(parse_health(200, r#"{"app":"other","version":"4.8.0","token":"t"}"#), None);
        assert_eq!(parse_health(200, "<html>a dev server</html>"), None);
        assert_eq!(
            parse_health(200, r#"{"app":"vyuha","version":"4.8.0","token":null}"#),
            Some(health(None, "4.8.0"))
        );
    }

    #[test]
    fn a_taken_port_is_ours_only_with_the_same_version() {
        let ours = health(Some("old-launch"), "4.8.0");
        assert_eq!(taken_port(Some(&ours), "4.8.0"), TakenPort::OurOrphan);
        assert_eq!(taken_port(Some(&health(None, "4.7.0")), "4.8.0"), TakenPort::Foreign);
        assert_eq!(taken_port(None, "4.8.0"), TakenPort::Foreign);
    }

    #[test]
    fn the_failure_page_reasons_match_failed_html() {
        assert_eq!(FailReason::Port.as_str(), "port");
        assert_eq!(FailReason::Timeout.as_str(), "timeout");
        assert_eq!(FailReason::Exited.as_str(), "exited");
        assert_eq!(percent_encode(r"C:\Users\a b\logs"), "C%3A%5CUsers%5Ca%20b%5Clogs");
    }

    #[test]
    fn boot_tokens_differ_per_call() {
        let (a, b) = (boot_token(), boot_token());
        assert_eq!(a.len(), 32);
        assert_ne!(a, b);
    }
}
