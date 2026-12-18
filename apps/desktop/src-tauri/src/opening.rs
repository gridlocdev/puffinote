//! Opening folders and Markdown files: from the command line, Finder, the Dock, or a second start. A folder opens in the
//! notebook window; each Markdown file gets a window of its own (PRD §3.2).

use serde_json::json;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::files::Asked;
use crate::{Desktop, lock, tell_page, window};

/// What was asked for before there was a window to show it in.
#[derive(Default)]
pub struct Waiting {
    /// What Finder opened the app with, which can arrive before the app is set up.
    early: Mutex<Vec<PathBuf>>,
    /// Folders for the notebook window, until its page has loaded.
    folders: Mutex<Vec<PathBuf>>,
    /// Held while a window is looked for and made, so one file asked for twice gets one window.
    opening: Mutex<()>,
}

/// The first windows. Started for Markdown files alone, the app shows just their windows.
pub fn start(app: &AppHandle, args: &[OsString]) -> tauri::Result<()> {
    let waiting = app.state::<Waiting>();
    let early = std::mem::take(&mut *lock(&waiting.early));
    let cwd = std::env::current_dir().unwrap_or_default();
    let asked =
        Asked::new(early.iter().map(|p| p.as_os_str()).chain(args.iter().map(|a| a.as_os_str())), &cwd);
    grant_all(app, &asked.folders);
    if asked.files.is_empty() || !asked.folders.is_empty() {
        lock(&waiting.folders).extend(asked.folders);
        window::create(app, None)?;
    }
    for file in &asked.files {
        open_file(app, file)?;
    }
    Ok(())
}

/// Opened in Finder, dropped on the Dock icon, or Puffinote as the default app. Elsewhere only the checks ask.
#[cfg(any(target_os = "macos", debug_assertions))]
pub fn open_from_system(app: &AppHandle, paths: Vec<PathBuf>) {
    if app.try_state::<Desktop>().is_none() {
        lock(&app.state::<Waiting>().early).extend(paths);
        return;
    }
    let asked = Asked::new(&paths, Path::new("/"));
    if !asked.is_empty() {
        grant_all(app, &asked.folders);
        aside(app, move |app| open(app, asked.folders, &asked.files));
    }
}

/// Started again while it runs: what that start named opens here, or the notebook window comes to the front.
pub fn second_instance(app: &AppHandle, args: Vec<String>, cwd: PathBuf) {
    let args = args.into_iter().filter(|arg| !arg.starts_with('-'));
    let asked = Asked::new(args, &cwd);
    aside(app, move |app| {
        if !asked.files.is_empty() {
            return open(app, Vec::new(), &asked.files);
        }
        grant_all(app, &asked.folders);
        let notebook = window::notebook(app);
        if let Some(notebook) = &notebook {
            window::bring_up(notebook)?;
        }
        // One notebook window, so one notebook: the last one named.
        let last = asked.folders.last().cloned();
        if last.is_some() || notebook.is_none() {
            open_folders(app, last.into_iter().collect())
        } else {
            Ok(())
        }
    });
}

/// Chosen in the Dock: a new notebook window when there is none.
#[cfg(target_os = "macos")]
pub fn reopen(app: &AppHandle) {
    aside(app, |app| {
        let windows = window::all(app);
        if windows.is_empty() {
            return open_folders(app, Vec::new());
        }
        if windows.iter().all(|w| w.is_minimized().unwrap_or(false)) {
            return window::bring_up(&windows[0]);
        }
        Ok(())
    });
}

/// Does `act` on another thread. Windows can't make a window while it handles an event.
fn aside(app: &AppHandle, act: impl FnOnce(&AppHandle) -> tauri::Result<()> + Send + 'static) {
    let app = app.clone();
    std::thread::spawn(move || {
        let done = {
            let waiting = app.state::<Waiting>();
            let _one_at_a_time = lock(&waiting.opening);
            act(&app)
        };
        if let Err(e) = done {
            eprintln!("Could not open a window: {e}");
        }
    });
}

fn open(app: &AppHandle, folders: Vec<PathBuf>, files: &[PathBuf]) -> tauri::Result<()> {
    if !folders.is_empty() {
        open_folders(app, folders)?;
    }
    files.iter().try_for_each(|file| open_file(app, file))
}

fn grant_all(app: &AppHandle, folders: &[PathBuf]) {
    for folder in folders {
        app.state::<Desktop>().grants.grant(folder);
    }
}

/// Opens folders in the notebook window, making one if there is none. They wait until its page has loaded.
fn open_folders(app: &AppHandle, folders: Vec<PathBuf>) -> tauri::Result<()> {
    lock(&app.state::<Waiting>().folders).extend(folders);
    let Some(window) = window::notebook(app) else { return window::create(app, None).map(|_| ()) };
    if app.state::<Desktop>().with(window.label(), |info| info.loaded) == Some(true) {
        send_folders(&window);
    }
    Ok(())
}

/// Tells the notebook window's page which folders to open.
pub fn send_folders(window: &WebviewWindow) {
    for folder in std::mem::take(&mut *lock(&window.state::<Waiting>().folders)) {
        tell_page(window, "openFolder", &json!(folder));
    }
}

/// Brings up the window that edits `file` on its own, or makes one.
fn open_file(app: &AppHandle, file: &Path) -> tauri::Result<()> {
    if let Some(open) = window::for_file(app, file) {
        return window::bring_up(&open);
    }
    crate::add_recent(app, file);
    window::create(app, Some(file)).map(|_| ())
}
