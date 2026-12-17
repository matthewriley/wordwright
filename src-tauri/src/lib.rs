use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
use tauri::RunEvent;

// Paths from an OS file-open that arrived before the frontend was ready to
// listen (see queue_open below) — drained once via the take_pending_files
// command on startup, so nothing queued during Rust-side startup is lost
// waiting for a JS event listener to attach.
struct PendingOpens(Mutex<Vec<String>>);

impl PendingOpens {
    fn new() -> Self {
        PendingOpens(Mutex::new(Vec::new()))
    }

    // Appends — a second launch's argv must add to what a `RunEvent::Opened`
    // or the first launch already queued, never replace it. An empty argv
    // entry is not a file; queueing it would make the frontend try to open "".
    fn push(&self, path: String) {
        if path.is_empty() {
            return;
        }
        self.0.lock().unwrap().push(path);
    }

    // Drains the queue: the frontend calls take_pending_files once on startup
    // and a second call must not replay the same paths.
    fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.0.lock().unwrap())
    }
}

// Fed from three places: a second-instance launch's argv (single_instance
// plugin), this instance's own launch argv (.setup(), Windows/Linux), and
// RunEvent::Opened (macOS, both its first launch and any later opens while
// running — see the .run() closure below for why). Always pushes to the
// pending queue (covers the startup race) and best-effort emits a live
// event (covers a later open while the frontend is already listening);
// also brings the window to front, which is the actual "single instance"
// behavor from the user's perspective.
fn queue_open<R: Runtime>(app: &AppHandle<R>, path: String) {
    if let Some(state) = app.try_state::<PendingOpens>() {
        state.push(path.clone());
    }
    let _ = app.emit("open-file", path);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn take_pending_files(state: State<PendingOpens>) -> Vec<String> {
    state.take()
}

// uxtheme's PreferredAppMode values: Default, AllowDark, ForceDark, ForceLight.
// Only an explicit light/dark request is forced; system mode (None) and any
// unknown value follow the OS, which is what Tauri's own startup call does.
fn menu_app_mode(theme: Option<&str>) -> i32 {
    match theme {
        Some("light") => 3,
        Some("dark") => 2,
        _ => 1,
    }
}

// Windows draws a dropdown opened from the menu bar with its own theme engine,
// which follows a process-wide "preferred app mode" rather than the window
// theme setTheme() applies: that reaches the title bar (a DWM attribute) and
// the menu bar (muda repaints it), but not the popups. Tauri only ever sets the
// mode to "follow the OS" at startup, so an app switched to light on a
// dark-mode OS still opened dark menus.
#[cfg(windows)]
fn set_windows_menu_theme(mode: i32) {
    use std::sync::OnceLock;
    use windows::core::{w, PCSTR};
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

    type SetPreferredAppMode = unsafe extern "system" fn(i32) -> i32;
    type FlushMenuThemes = unsafe extern "system" fn();

    // Both are ordinal-only exports (135 and 136), absent before Windows 10
    // 1903; a build without them is simply left alone.
    static UXTHEME: OnceLock<Option<(SetPreferredAppMode, FlushMenuThemes)>> = OnceLock::new();
    let Some((set_preferred_app_mode, flush_menu_themes)) = *UXTHEME.get_or_init(|| unsafe {
        let module = LoadLibraryW(w!("uxtheme.dll")).ok()?;
        let set_preferred_app_mode = GetProcAddress(module, PCSTR::from_raw(135 as *const u8))?;
        let flush_menu_themes = GetProcAddress(module, PCSTR::from_raw(136 as *const u8))?;
        Some((
            std::mem::transmute::<_, SetPreferredAppMode>(set_preferred_app_mode),
            std::mem::transmute::<_, FlushMenuThemes>(flush_menu_themes),
        ))
    }) else {
        return;
    };

    unsafe {
        set_preferred_app_mode(mode);
        // uxtheme caches the menu theme; without this the next popup can still
        // be created with the previous mode.
        flush_menu_themes();
    }
}

// Called from preferences.ts alongside window.setTheme(). The mode is applied
// to the process rather than the window because that is the scope Windows uses
// for popup menus, and it takes effect on the next menu the user opens.
#[tauri::command]
fn set_menu_theme(theme: Option<String>) {
    let mode = menu_app_mode(theme.as_deref());
    #[cfg(windows)]
    set_windows_menu_theme(mode);
    #[cfg(not(windows))]
    let _ = mode;
}

// Spec 016: PDF export is the platform's own print panel, opened on the
// webview that already rendered the document — no PDF crate, no second
// renderer. macOS runs WKWebView's printOperation, Windows evaluates
// window.print(); both are Tauri's `WebviewWindow::print`, which is
// `#[cfg(desktop)]` and therefore always present here. The frontend swaps in
// a print-only DOM surface and calls this while it is mounted.
#[tauri::command]
fn print_webview(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // First plugin registered, per its own docs — it needs to detect
        // and redirect a second launch before any other plugin's setup
        // work runs in that (about to exit) second process.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            for path in argv.into_iter().skip(1) {
                queue_open(app, path);
            }
        }))
        .manage(PendingOpens::new())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_os::init())
        // Update flow is driven entirely from the frontend (src/updater.ts);
        // process is only registered for relaunch() after an install.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![take_pending_files, set_menu_theme, print_webview])
        .setup(|app| {
            // This instance's own launch args — covers Windows/Linux
            // opening a file for the first time (macOS delivers that via
            // RunEvent::Opened instead, handled below). Runs before the
            // webview loads any frontend content, so there's no race with
            // the frontend's own startup check.
            for path in std::env::args().skip(1) {
                if !path.starts_with('-') {
                    queue_open(app.handle(), path);
                }
            }

            // Disables WebView2's own reserved "browser accelerator keys"
            // (Ctrl+F/Ctrl+P/F5/etc.) so they can't trigger WebView2's own
            // browser-style UI (find-in-page, print, reload) inside what's
            // meant to be a native desktop app. Investigated as a fix for
            // Ctrl+W not closing tabs, but live diagnosis showed the real
            // cause is elsewhere (Tauri's own Windows accelerator dispatch
            // — see keyboard-shortcuts.ts on the frontend for the actual
            // fix); this setting is unrelated to that bug and kept only as
            // a reasonable defensive default. Tauri doesn't expose it
            // directly, so this drops to the raw WebView2 COM settings object
            // via the officially-supported with_webview() escape hatch — the
            // one exception to this project's "thin Rust host" rule, since
            // there's no other way to reach native host configuration
            // Tauri's own API doesn't cover.
            #[cfg(windows)]
            {
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
                use windows::core::Interface;

                let window = app.get_webview_window("main").expect("main window must exist");
                window.with_webview(|platform_webview| unsafe {
                    let Ok(core) = platform_webview.controller().CoreWebView2() else { return };
                    let Ok(settings) = core.Settings() else { return };
                    let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() else { return };
                    let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
                })?;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    // .run(context) is a shorthand for .build(context)?.run(|_, _| {}) — a
    // no-op event callback that silently drops RunEvent::Opened, the only
    // way macOS delivers an opened file (both on first launch and any
    // later open while already running; Windows/Linux never emit this,
    // relying on argv instead — see queue_open's other two call sites).
    app.run(move |_app_handle, _event| {
        // RunEvent::Opened only exists on macOS/iOS/Android (Windows/Linux
        // rely solely on argv instead — see queue_open's other two call
        // sites) — the variant itself doesn't compile on other platforms,
        // not just "never fires", so the whole match is cfg-gated.
        #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
        if let RunEvent::Opened { urls } = _event {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    queue_open(_app_handle, path.to_string_lossy().into_owned());
                }
            }
        }
    });
}

// Spec 012's Rust layer. `queue_open` itself needs an `AppHandle`, which a
// unit test can't build without a running app, so the queue is split into
// `PendingOpens::push`/`take` and those are what these exercise — exactly
// the behaviour the frontend depends on (drain once, append never replace).
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn take_returns_queued_paths_in_order_and_empties_the_queue() {
        let queue = PendingOpens::new();
        queue.push("/tmp/first.md".into());
        queue.push("/tmp/second.md".into());

        assert_eq!(queue.take(), vec!["/tmp/first.md", "/tmp/second.md"]);
        assert!(
            queue.take().is_empty(),
            "a second drain must not replay the first one"
        );
    }

    #[test]
    fn pushing_appends_rather_than_replacing() {
        // The single-instance callback pushes each argv entry in turn; a
        // replace would lose every earlier file.
        let queue = PendingOpens::new();
        queue.push("a.md".into());
        queue.push("b.md".into());
        queue.push("c.md".into());

        assert_eq!(queue.take(), vec!["a.md", "b.md", "c.md"]);
    }

    #[test]
    fn empty_paths_are_ignored() {
        // An empty argv entry is not a file, and the frontend would otherwise
        // try to read "".
        let queue = PendingOpens::new();
        queue.push(String::new());
        queue.push("real.md".into());

        assert_eq!(queue.take(), vec!["real.md"]);
    }

    #[test]
    fn a_fresh_queue_is_empty() {
        assert!(PendingOpens::new().take().is_empty());
    }

    #[test]
    fn menu_app_mode_forces_the_requested_theme() {
        // 2/3 are uxtheme's ForceDark/ForceLight: an explicit choice must win
        // over the OS theme, which is the bug this fixes.
        assert_eq!(menu_app_mode(Some("dark")), 2);
        assert_eq!(menu_app_mode(Some("light")), 3);
    }

    #[test]
    fn menu_app_mode_follows_the_os_without_an_explicit_theme() {
        // 1 is AllowDark: system mode, and any value the frontend should not
        // send, fall back to following the OS rather than forcing a theme.
        assert_eq!(menu_app_mode(None), 1);
        assert_eq!(menu_app_mode(Some("system")), 1);
        assert_eq!(menu_app_mode(Some("neon")), 1);
    }
}
