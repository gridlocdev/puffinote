//! What the page can ask of the app (`PuffinoteNative` in packages/ui, through bridge.js). Every path is checked: a
//! notebook window may touch what is inside the granted folders, and a window for one file that file alone.

use serde_json::{Value, json};
use std::borrow::Cow;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use tauri::ipc::{Invoke, InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State, WebviewWindow, Wry};
use tauri_plugin_dialog::MessageDialogKind;
use tauri_plugin_opener::OpenerExt;

use crate::files::{self, Entry, Expected, FORBIDDEN, Reply, file_error, text};
use crate::grants::absolute;
use crate::paths::name_of;
use crate::{Desktop, dialogs, lock, menu, watch, window};

pub fn handler() -> impl Fn(Invoke<Wry>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        pick_folder,
        folder_gone,
        list,
        read,
        write,
        mkdir,
        move_entry,
        trash_entry,
        reveal,
        open_external,
        save_pdf,
        watch_folder,
        set_title,
        set_title_bar_height,
        set_menu,
        open_link,
        close_window,
        close_ack,
        confirm_close,
        close_ready,
        cancel_close,
        drag_window,
        title_bar_double_click,
        clipboard_text,
    ]
}

#[derive(Clone, Copy, PartialEq)]
enum Access {
    Read,
    Write,
    /// Move, delete, make folders: never in a window for one file.
    Change,
}

/// The path, unless the window may not use it so.
fn guard(window: &WebviewWindow, path: &str, access: Access) -> Reply<PathBuf> {
    let path = absolute(path).ok_or(FORBIDDEN)?;
    let allowed = may(window, &path, access);
    if allowed { Ok(path) } else { Err(FORBIDDEN.into()) }
}

fn may(window: &WebviewWindow, path: &Path, access: Access) -> bool {
    let desktop = window.state::<Desktop>();
    match (desktop.single(window.label()), access) {
        (None, _) => desktop.grants.allows(path),
        (Some(single), Access::Read) => single.reads(path),
        (Some(single), Access::Write) => single.writes(path),
        (Some(_), Access::Change) => false,
    }
}

#[tauri::command(async)]
fn pick_folder(window: WebviewWindow, desktop: State<Desktop>) -> Option<PathBuf> {
    let folder = dialogs::pick_folder(&window)?;
    desktop.grants.grant(&folder);
    crate::add_recent(window.app_handle(), &folder);
    Some(folder)
}

/// Is a folder opened before clearly deleted? Not when its parent is gone too: the drive or share isn't there.
#[tauri::command(async)]
fn folder_gone(desktop: State<Desktop>, path: &str) -> bool {
    // Only folders opened before: the page learns nothing about other paths.
    let Some(folder) = absolute(path).filter(|p| desktop.grants.is_root(p)) else { return false };
    folder.parent().is_some_and(Path::is_dir) && std::fs::metadata(&folder).is_err()
}

/// Listing a notebook's own folder is how one opens. A folder that isn't granted yet (a recent one, with the app's own
/// files lost) is asked about.
#[tauri::command(async)]
fn list(window: WebviewWindow, desktop: State<Desktop>, dir: &str) -> Reply<Vec<Entry>> {
    let folder = absolute(dir).ok_or(FORBIDDEN)?;
    if let Some(single) = desktop.single(window.label()) {
        if folder != single.folder {
            return Err(FORBIDDEN.into());
        }
        let mut entries = files::list(&folder, |p| single.reads(p))?;
        entries.retain(|entry| entry.is_file_named(&name_of(&single.file)));
        return Ok(entries);
    }
    if !desktop.grants.allows(&folder) {
        if !std::fs::metadata(&folder).map_err(|e| file_error(&e, &folder))?.is_dir() {
            return Err(FORBIDDEN.into());
        }
        let question = dialogs::Question {
            message: &format!("Open “{}” as a notebook?", name_of(&folder)),
            detail: &folder.to_string_lossy(),
            kind: MessageDialogKind::Info,
            buttons: &["Open", "Cancel"],
            cancel: 1,
        };
        if dialogs::ask(window.app_handle(), Some(&window), question) != 0 {
            return Err("Opening the folder was cancelled".into());
        }
        desktop.grants.grant(&folder);
    }
    files::list(&folder, |p| desktop.grants.allows(p))
}

/// A file's bytes, with its time and version in front: the length of that JSON as four bytes, the JSON, the file.
#[tauri::command(async)]
fn read(window: WebviewWindow, path: &str) -> Reply<Response> {
    let file = guard(&window, path, Access::Read)?;
    let data = files::read(&file).map_err(|e| file_error(&e, &file))?;
    let about = json!({ "modified": data.modified, "version": data.version }).to_string();
    let length = u32::try_from(about.len()).map_err(text)?;
    Ok(Response::new([&length.to_le_bytes(), about.as_bytes(), &data.bytes].concat()))
}

/// Saves a file: the request's body is its bytes, and the headers say where (percent-encoded) and over which version.
#[tauri::command(async)]
fn write(request: Request<'_>, window: WebviewWindow, desktop: State<'_, Desktop>) -> Reply<String> {
    let header = |name| request.headers().get(name).and_then(|v| v.to_str().ok());
    let path: Cow<str> = percent_encoding::percent_decode_str(header("path").ok_or(FORBIDDEN)?)
        .decode_utf8()
        .map_err(|_| FORBIDDEN)?;
    let file = guard(&window, &path, Access::Write)?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err(FORBIDDEN.into()) };
    let expected = Expected {
        version: header("expected"),
        force: header("force") == Some("true"),
        create: header("create") == Some("true"),
    };
    let allows = |p: &Path| may(&window, p, Access::Write);
    let version = files::save(&desktop.locks, &file, bytes, expected, allows)?;
    lock(&desktop.known).insert(file, version.clone());
    Ok(version)
}

#[tauri::command(async)]
fn mkdir(window: WebviewWindow, path: &str) -> Reply<()> {
    let folder = guard(&window, path, Access::Change)?;
    if folder.is_file() {
        return Err(files::exists_already(&folder));
    }
    std::fs::create_dir_all(&folder).map_err(text)
}

#[tauri::command(async)]
fn move_entry(window: WebviewWindow, desktop: State<Desktop>, from: &str, to: &str) -> Reply<()> {
    let (from, to) = (guard(&window, from, Access::Change)?, guard(&window, to, Access::Change)?);
    files::move_entry(&desktop.locks, &from, &to, |p| desktop.grants.is_root(p))
}

/// Moves a file or folder to the system's Trash. One that is gone already is fine; a notebook itself is refused.
#[tauri::command(async)]
fn trash_entry(window: WebviewWindow, desktop: State<Desktop>, path: &str) -> Reply<()> {
    let path = guard(&window, path, Access::Change)?;
    if desktop.grants.is_root(&path) {
        return Err(FORBIDDEN.into());
    }
    if std::fs::metadata(&path).is_err() {
        return Ok(());
    }
    if desktop.headless {
        // A check's own Trash, not the user's.
        let trash = desktop.folder.join("Trash");
        std::fs::create_dir_all(&trash).map_err(text)?;
        return std::fs::rename(&path, trash.join(name_of(&path))).map_err(text);
    }
    #[allow(unused_mut, reason = "only macOS has a choice")]
    let mut context = trash::TrashContext::new();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        // Finder would need the user's permission to be controlled, and plays a sound.
        context.set_delete_method(DeleteMethod::NsFileManager);
    }
    context.delete(&path).map_err(text)
}

#[tauri::command(async)]
fn reveal(window: WebviewWindow, path: &str) -> Reply<()> {
    reveal_file(&window, guard(&window, path, Access::Read)?)
}

fn reveal_file(window: &WebviewWindow, file: PathBuf) -> Reply<()> {
    let desktop = window.state::<Desktop>();
    if desktop.headless {
        desktop.dialogs.note(|log| log.revealed.push(file));
        return Ok(());
    }
    window.opener().reveal_item_in_dir(&file).map_err(text)
}

/// Opens a document in its default app. An app or a script is only shown in Finder or the file manager.
#[tauri::command(async)]
fn open_external(window: WebviewWindow, desktop: State<Desktop>, path: &str) -> Reply<()> {
    let file = guard(&window, path, Access::Read)?;
    if !files::is_openable(&file) {
        return reveal_file(&window, file);
    }
    if desktop.headless {
        desktop.dialogs.note(|log| log.opened.push(file));
        return Ok(());
    }
    window.opener().open_path(file.to_string_lossy(), None::<&str>).map_err(text)
}

/// Asks where to save a PDF, lays `html` out for print and writes it there. False when the user cancels. Only on macOS:
/// elsewhere the page prints it itself, and the system's print dialog can save a PDF.
#[cfg(target_os = "macos")]
#[tauri::command(async)]
fn save_pdf(window: WebviewWindow, html: &str, name: &str) -> Reply<bool> {
    let Some(file) = dialogs::pick_place(&window, &crate::pdf::file_name(name)) else { return Ok(false) };
    let bytes = crate::pdf::from_html(window.app_handle(), html)?;
    files::write_atomic(&file, &bytes).map_err(text)?;
    Ok(true)
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn save_pdf() -> Reply<bool> {
    Err("Print the note instead.".into())
}

/// Watches the window's notebook folder, or with None stops. The page hears of every change the app didn't make.
#[tauri::command(async)]
fn watch_folder(window: WebviewWindow, desktop: State<Desktop>, root: Option<&str>) {
    window::stop_watching(&desktop, window.label());
    let Some(root) = root.and_then(absolute) else { return };
    let single = desktop.single(window.label());
    match &single {
        Some(single) if root != single.folder => return,
        None if !desktop.grants.is_root(&root) => return,
        None => crate::add_recent(window.app_handle(), &root),
        Some(_) => {}
    }
    let (app, label) = (window.app_handle().clone(), window.label().to_string());
    // Its own folder, not the folders inside (that may be all of Downloads), and only the file reported.
    let deep = single.is_none();
    let report = move |mut paths: Vec<PathBuf>| {
        let desktop = app.state::<Desktop>();
        if let Some(single) = &single {
            // The whole folder is reported when changes were missed, so the file may be among them.
            let missed = paths.contains(&single.folder);
            paths.retain(|p| *p == single.file);
            if missed && paths.is_empty() {
                paths.push(single.file.clone());
            }
        }
        paths.retain(|p| !is_own_save(&desktop, p));
        if !paths.is_empty()
            && let Some(window) = app.get_webview_window(&label)
        {
            crate::tell_page(&window, "changed", &json!(paths));
        }
    };
    let watch = watch::watch_folder(&root, deep, watch::Timing::default(), report);
    desktop.with(window.label(), |info| info.watching = Some((root, watch)));
}

/// Is the file as the app last wrote it? One changed by another app since is forgotten, unless a newer save of the app's
/// own landed meanwhile.
fn is_own_save(desktop: &Desktop, path: &Path) -> bool {
    let Some(known) = lock(&desktop.known).get(path).cloned() else { return false };
    if files::version(path).is_some_and(|now| files::same_version(&now, &known)) {
        return true;
    }
    let mut all = lock(&desktop.known);
    if all.get(path) == Some(&known) {
        all.remove(path);
    }
    false
}

#[tauri::command]
fn set_title(window: WebviewWindow, title: &str, dirty: bool) -> Reply<()> {
    window.set_title(title).map_err(text)?;
    #[cfg(target_os = "macos")]
    crate::mac::set_edited(&window, dirty).map_err(text)?;
    #[cfg(not(target_os = "macos"))]
    let _ = dirty;
    Ok(())
}

/// Centres the traffic lights in a title bar this tall.
#[tauri::command]
fn set_title_bar_height(window: WebviewWindow, height: f64) -> Reply<()> {
    if !(14.0..=80.0).contains(&height) {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    crate::mac::centre_lights(&window, height).map_err(text)?;
    #[cfg(not(target_os = "macos"))]
    let _ = window;
    Ok(())
}

#[tauri::command]
fn set_menu(window: WebviewWindow, desktop: State<Desktop>, items: Vec<Value>) {
    let items = menu::page_items(&items, window.label());
    desktop.with(window.label(), |info| info.menu = Some(items));
    // The menu bar is the app's on macOS: it follows the window in front, and each puts its own back when it comes there.
    let front = window::focused(window.app_handle());
    if cfg!(not(target_os = "macos")) || front.is_none_or(|front| front.label() == window.label()) {
        window::show_menu(window.app_handle(), Some(&window));
    }
}

#[tauri::command(async)]
fn open_link(app: AppHandle, url: &str) {
    crate::open_link(&app, url);
}

/// `window.close()` in the page.
#[tauri::command]
fn close_window(window: WebviewWindow) {
    window::ask_to_close(&window);
}

/// The page is alive and deciding whether the window may close.
#[tauri::command]
fn close_ack(window: WebviewWindow, desktop: State<Desktop>) {
    desktop.with(window.label(), |info| info.closing.answered());
}

/// The page lets the window go. It is hidden at once, and stays until the page has written what it keeps on its way out.
#[tauri::command]
fn confirm_close(window: WebviewWindow) {
    window::leave(&window);
}

#[tauri::command]
fn close_ready(window: WebviewWindow, desktop: State<Desktop>) {
    if desktop.with(window.label(), |info| info.closing.is_allowed()) == Some(true) {
        window::destroy(&window);
    }
}

#[tauri::command]
fn cancel_close(desktop: State<Desktop>) {
    desktop.quitting.store(false, Ordering::SeqCst);
}

#[tauri::command]
fn drag_window(window: WebviewWindow, desktop: State<Desktop>) -> Reply<()> {
    if desktop.headless {
        desktop.dialogs.note(|log| log.title_bar.push("drag"));
        return Ok(());
    }
    window.start_dragging().map_err(text)
}

#[tauri::command]
fn title_bar_double_click(window: WebviewWindow, desktop: State<Desktop>) -> Reply<()> {
    if desktop.headless {
        desktop.dialogs.note(|log| log.title_bar.push("double-click"));
        return Ok(());
    }
    window::title_bar_double_click(&window).map_err(text)
}

/// The clipboard's text, for Paste in the app's own menus: WebKit would ask in a bubble each time.
#[cfg(target_os = "macos")]
#[tauri::command(async)]
fn clipboard_text() -> String {
    crate::mac::clipboard_text()
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn clipboard_text() -> Reply<String> {
    Err("The page reads the clipboard itself.".into())
}
