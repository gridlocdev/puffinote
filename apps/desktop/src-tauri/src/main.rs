//! Puffinote desktop (PRD §3): the web build in native windows, one for the notebook and one for each Markdown file opened
//! on its own. The page reaches the disk only through `puffinoteNative` (bridge.js), which calls `commands.rs`.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(debug_assertions)]
mod checks;
mod commands;
mod dialogs;
mod downloads;
mod electron_import;
mod files;
mod grants;
#[cfg(target_os = "macos")]
mod mac;
mod media;
mod menu;
mod opening;
mod paths;
#[cfg(target_os = "macos")]
mod pdf;
#[cfg(test)]
mod testing;
mod updates;
mod watch;
mod window;
mod window_state;

use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, RunEvent, WebviewWindow, WindowEvent};
use tauri_plugin_opener::OpenerExt;

use files::FileLocks;
use grants::{FolderGrants, SingleFile};
use opening::Waiting;
use paths::Start;

/// How long WebKit may take to put the page's last `localStorage` writes on disk (it gathers them for half a second).
/// They are lost if the app ends first: a setting changed just before, or the recovery copy of unsaved text.
pub const STORAGE_WAIT: Duration = Duration::from_millis(1000);
/// How long after the start the daily update check runs.
const UPDATE_CHECK_DELAY: Duration = Duration::from_secs(5);

/// What the app knows about one window.
#[derive(Default)]
pub struct WindowInfo {
    /// What a window that edits one Markdown file may touch; None for a notebook window.
    pub single: Option<Arc<SingleFile>>,
    /// The page has loaded, so it may hold unsaved text.
    pub loaded: bool,
    /// The page's process ended while the window stays.
    pub page_gone: bool,
    pub closing: window::Closing,
    /// The menus the page last sent, shown while the window is in front.
    pub menu: Option<Vec<menu::Item>>,
    /// The folder being watched.
    pub watching: Option<(PathBuf, watch::FolderWatch)>,
}

pub struct Desktop {
    pub headless: bool,
    /// A profile of its own (`--user-data-dir`), so the page's storage is its own too.
    pub own_profile: bool,
    /// The app's own files.
    pub folder: PathBuf,
    pub grants: FolderGrants,
    pub locks: FileLocks,
    /// The version last written per file, so the watcher can leave out the app's own saves.
    pub known: Mutex<HashMap<PathBuf, String>>,
    /// By label, the oldest first.
    pub windows: Mutex<Vec<(String, WindowInfo)>>,
    /// For the labels: one is never used twice.
    pub window_count: AtomicU32,
    pub memory: window::WindowMemory,
    pub quitting: AtomicBool,
    /// When the storage of a window that just went has surely reached the disk: the app can't end before.
    pub settled_at: Mutex<Option<Instant>>,
    pub updates: updates::Checks,
    pub dialogs: dialogs::Headless,
    /// The menu bar there is: whose, and what is in it.
    pub shown_menu: Mutex<Option<(String, Vec<menu::Item>)>>,
}

impl Desktop {
    /// Reads or changes what is known about a window; None once it is gone.
    pub fn with<T>(&self, label: &str, act: impl FnOnce(&mut WindowInfo) -> T) -> Option<T> {
        lock(&self.windows).iter_mut().find(|(known, _)| known == label).map(|(_, info)| act(info))
    }

    pub fn single(&self, label: &str) -> Option<Arc<SingleFile>> {
        self.with(label, |info| info.single.clone()).flatten()
    }

    /// May a page load `file` (a picture in a note)? Inside a notebook, or beside a file open on its own.
    fn may_load(&self, file: &Path) -> bool {
        let singles: Vec<_> = lock(&self.windows).iter().filter_map(|(_, w)| w.single.clone()).collect();
        self.grants.allows(file) || singles.iter().any(|single| single.reads(file))
    }

    fn updates_file(&self) -> PathBuf {
        self.folder.join("updates.json")
    }
}

/// A lock that another thread's panic doesn't poison for good.
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Runs the page's listeners for `event` (bridge.js).
pub fn tell_page(window: &WebviewWindow, event: &str, value: &Value) {
    if let Err(e) = window.eval(format!("__puffinoteHost.send({}, {value})", json!(event))) {
        eprintln!("The page could not be told about {event}: {e}");
    }
}

/// Opens a link from a note in the browser or the mail app; anything else is refused.
pub fn open_link(app: &AppHandle, url: &str) {
    let Ok(url) = tauri::Url::parse(url) else { return };
    if !matches!(url.scheme(), "http" | "https" | "mailto") {
        return;
    }
    let desktop = app.state::<Desktop>();
    if desktop.headless {
        desktop.dialogs.note(|log| log.links.push(url.into()));
    } else if let Err(e) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("Could not open {url}: {e}");
    }
}

/// Adds a file or folder to the system's list of recent documents.
pub fn add_recent(app: &AppHandle, path: &Path) {
    let desktop = app.state::<Desktop>();
    if desktop.headless {
        desktop.dialogs.note(|log| log.recent.push(path.to_path_buf()));
        return;
    }
    add_to_system_recents(app, path);
}

#[cfg(target_os = "macos")]
fn add_to_system_recents(app: &AppHandle, path: &Path) {
    mac::add_recent(app, path);
}

/// Linux has no system list of recent documents that the app adds to.
#[cfg(not(any(target_os = "macos", windows)))]
fn add_to_system_recents(_app: &AppHandle, _path: &Path) {}

#[cfg(windows)]
fn add_to_system_recents(_app: &AppHandle, path: &Path) {
    use std::os::windows::ffi::OsStrExt;
    /// The path is UTF-16.
    const SHARD_PATHW: u32 = 3;
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SHAddToRecentDocs(flags: u32, item: *const std::ffi::c_void);
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    // SAFETY: the path ends in a zero and lives through the call.
    unsafe { SHAddToRecentDocs(SHARD_PATHW, wide.as_ptr().cast()) };
}

/// A menu item was chosen: the app's own, or a command for the page of the window its id names.
pub fn run_menu_item(app: &AppHandle, id: &str) {
    match id {
        menu::QUIT => return quit(app),
        menu::CHECK_UPDATES => return updates::check(app, true),
        menu::AUTO_UPDATES => return updates::toggle_automatic(app),
        menu::MINIMIZE => {
            if let Some(window) = window::focused(app) {
                let _ = window.minimize();
            }
            return;
        }
        _ => {}
    }
    let Some((label, command)) = id.split_once(':') else { return };
    let Some(window) = app.get_webview_window(label) else { return };
    // The system flips the tick of the item chosen. Only the page knows whether it should be there.
    if let Some(item) = window::menu_bar(&window).and_then(|menu| menu::checkbox(&menu, id)) {
        let _ = item.is_checked().and_then(|on| item.set_checked(!on));
    }
    tell_page(&window, "command", &json!(command));
}

/// Quits once every window has saved and closed. A page that asks about unsaved notes can call it off.
pub fn quit(app: &AppHandle) {
    let desktop = app.state::<Desktop>();
    desktop.quitting.store(true, Ordering::SeqCst);
    let windows = window::all(app);
    for window in &windows {
        window::ask_to_close(window);
    }
    if windows.is_empty() {
        end_when_settled(app);
    }
}

/// Ends the app once the pages' storage is on the disk.
fn end_when_settled(app: &AppHandle) {
    let left = time_to_settle(&app.state::<Desktop>());
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(left);
        app.exit(0);
    });
}

fn time_to_settle(desktop: &Desktop) -> Duration {
    lock(&desktop.settled_at).map_or(Duration::ZERO, |at| at.saturating_duration_since(Instant::now()))
}

fn setup(app: &AppHandle, start: &Start, folder: PathBuf) -> Result<(), Box<dyn std::error::Error>> {
    std::fs::create_dir_all(&folder)?;
    app.manage(Desktop {
        headless: start.headless,
        own_profile: start.profile.is_some(),
        grants: FolderGrants::load(folder.join("granted-folders.json")),
        memory: window::WindowMemory::load(app, &folder, !start.headless),
        folder,
        locks: FileLocks::default(),
        known: Mutex::default(),
        windows: Mutex::default(),
        window_count: AtomicU32::new(0),
        quitting: AtomicBool::new(false),
        settled_at: Mutex::default(),
        updates: updates::Checks::default(),
        dialogs: dialogs::Headless::default(),
        shown_menu: Mutex::default(),
    });
    #[cfg(target_os = "macos")]
    {
        mac::spell_as_a_browser_does();
        mac::save_before_terminating(app);
        window::show_menu(app, None);
    }
    #[cfg(all(debug_assertions, target_os = "macos"))]
    if start.headless {
        mac::keep_off_the_clipboard();
    }
    opening::start(app, &start.args)?;
    let unwanted = std::env::var("PUFFINOTE_NO_UPDATE_CHECK").is_ok_and(|v| v == "1");
    if !start.headless && !cfg!(debug_assertions) && !unwanted {
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(UPDATE_CHECK_DELAY);
            updates::check_if_due(&app);
        });
    }
    Ok(())
}

fn on_run_event(app: &AppHandle, event: RunEvent) {
    match event {
        // `code` is None when the last window closed. A Mac app goes on without one.
        RunEvent::ExitRequested { code: None, api, .. } => {
            let Some(desktop) = app.try_state::<Desktop>() else { return };
            if cfg!(target_os = "macos") && !desktop.quitting.load(Ordering::SeqCst) {
                api.prevent_exit();
            } else if !time_to_settle(&desktop).is_zero() {
                api.prevent_exit();
                end_when_settled(app);
            }
        }
        // Files and folders from Finder or the Dock. At a launch this comes before the app is set up.
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            let paths: Vec<PathBuf> = urls.iter().filter_map(|url| url.to_file_path().ok()).collect();
            opening::open_from_system(app, paths);
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => opening::reopen(app),
        RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } => window::gone(app, &label),
        _ => {}
    }
}

fn main() {
    let headless = std::env::var("PUFFINOTE_HEADLESS").ok();
    let cwd = std::env::current_dir().unwrap_or_default();
    let start = Start::new(std::env::args_os().skip(1), headless.as_deref(), &cwd);
    // Before anything is made: a check must never reach the user's own notes.
    let folder = match start.data_folder(&dirs::config_dir().unwrap_or_default()) {
        Ok(folder) => folder,
        Err(refusal) => {
            eprintln!("{refusal}");
            std::process::exit(2);
        }
    };

    let mut builder = tauri::Builder::default()
        .manage(Waiting::default())
        .plugin(tauri_plugin_dialog::init())
        // Its own click handler would take every link and call a command the page may not: `open_link` opens them.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        // The app builds its own menu bar; until the page sends its part, it has only the app's.
        .enable_macos_default_menu(false);
    // A run with a profile of its own never meets the user's running copy.
    if !start.headless && start.profile.is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            opening::second_instance(app, args.into_iter().skip(1).collect(), PathBuf::from(cwd));
        }));
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder.on_web_content_process_terminate(window::page_gone);
    }
    let app = builder
        .register_asynchronous_uri_scheme_protocol(media::SCHEME, |context, request, responder| {
            let app = context.app_handle().clone();
            std::thread::spawn(move || {
                let desktop = app.state::<Desktop>();
                responder.respond(media::serve(&request, |file| desktop.may_load(file)));
            });
        })
        .invoke_handler(commands::handler())
        .on_menu_event(|app, event| run_menu_item(app, event.id().as_ref()))
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            if start.headless {
                app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
            }
            setup(app.handle(), &start, folder.clone())
        })
        .build(tauri::generate_context!())
        .expect("Puffinote could not start");
    app.run(on_run_event);
}
