//! The app's windows: making them, where they go (PRD §3), their menus, and closing them without losing unsaved text.

use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::Menu;
use tauri::webview::{Color, NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, Monitor, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, Wry,
};
use tauri_plugin_dialog::MessageDialogKind;

use crate::downloads::Downloads;
use crate::grants::SingleFile;
use crate::window_state::{Rect, SavedWindow, parse_saved_window, place_window};
use crate::{
    Desktop, STORAGE_WAIT, WindowInfo, dialogs, electron_import, files, lock, media, menu, open_link,
    opening, paths, tell_page, updates,
};

const MIN_SIZE: (f64, f64) = (560.0, 400.0);
/// A window for one file is about a page.
const FILE_SIZE: (f64, f64) = (860.0, 900.0);
/// Each further window for a file opens this much down and right, so they don't hide each other, and after this many
/// starts over.
const FILE_STEP: (f64, usize) = (28.0, 8);
/// How long the window has to stay put before its place is saved.
const SETTLE: Duration = Duration::from_millis(500);
/// How long the page has to answer that it heard the question, before the user may close the window anyway.
const CLOSE_ACK: Duration = Duration::from_secs(3);
/// How long a page that agreed to close has to write what it keeps on its way out.
const LEAVE_WAIT: Duration = Duration::from_secs(3);

/// A window that is never shown draws no frames, so a check's page gets them from a timer, and it counts as hidden,
/// which the page takes for "nobody is looking".
const HEADLESS_VIEW: &str = "Object.defineProperty(Document.prototype, 'hidden', { get: () => false });
Object.defineProperty(Document.prototype, 'visibilityState', { get: () => 'visible' });
globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(performance.now()), 16);
globalThis.cancelAnimationFrame = clearTimeout;";

/// A check's page can't open the system's file picker, which would show on the screen.
const HEADLESS_PICKER: &str = "const click = HTMLInputElement.prototype.click;
HTMLInputElement.prototype.click = function () {
  if (this.type !== 'file') return click.call(this);
  globalThis.__pickers = (globalThis.__pickers ?? 0) + 1;
};";

/// Where the notebook window is, kept in `window-state.json`.
pub struct WindowMemory {
    file: PathBuf,
    /// The place last known, with the size it has when not maximized.
    last: Mutex<Option<SavedWindow>>,
    /// Takes the label of a window that moved, for the thread that saves once it settles. None for a headless run, which
    /// opens at the default size and remembers nothing.
    moved: Option<Sender<String>>,
}

impl WindowMemory {
    pub fn load(app: &AppHandle, data: &Path, keep: bool) -> Self {
        let file = data.join("window-state.json");
        let last = files::read_json(&file).filter(|_| keep).and_then(parse_saved_window);
        Self { file, last: Mutex::new(last), moved: keep.then(|| save_when_settled(app.clone())) }
    }

    /// Saves where the window is, before returning.
    fn remember(&self, window: &WebviewWindow) {
        if self.moved.is_none() || window.state::<Desktop>().single(window.label()).is_some() {
            return;
        }
        let saved = self.look(window).map_err(files::text).and_then(|()| {
            let last = *lock(&self.last);
            last.map_or(Ok(()), |w| files::write_json(&self.file, &w).map_err(files::text))
        });
        if let Err(e) = saved {
            eprintln!("Could not remember the window position: {e}");
        }
    }

    /// Notes where the window is now. Maximized, minimized and full screen keep the size it goes back to.
    fn look(&self, window: &WebviewWindow) -> tauri::Result<()> {
        if window.is_minimized()? || window.is_fullscreen()? {
            return Ok(());
        }
        let (now, maximized) = (bounds(window)?, window.is_maximized()?);
        let mut last = lock(&self.last);
        let Rect { x, y, width, height } = match *last {
            Some(before) if maximized => before.rect(),
            _ => now,
        };
        *last = Some(SavedWindow { x, y, width, height, maximized });
        Ok(())
    }
}

fn save_when_settled(app: AppHandle) -> Sender<String> {
    let (sender, moved) = channel::<String>();
    std::thread::spawn(move || {
        while let Ok(mut label) = moved.recv() {
            loop {
                match moved.recv_timeout(SETTLE) {
                    Ok(next) => label = next,
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            if let Some(window) = app.get_webview_window(&label) {
                app.state::<Desktop>().memory.remember(&window);
            }
        }
    });
    sender
}

/// Every window, the oldest first.
pub fn all(app: &AppHandle) -> Vec<WebviewWindow> {
    find(app, |_| true)
}

fn find(app: &AppHandle, wanted: impl Fn(&WindowInfo) -> bool) -> Vec<WebviewWindow> {
    let desktop = app.state::<Desktop>();
    let labels: Vec<String> =
        lock(&desktop.windows).iter().filter(|(_, w)| wanted(w)).map(|(label, _)| label.clone()).collect();
    labels.iter().filter_map(|label| app.get_webview_window(label)).collect()
}

/// The first notebook window (not one editing a single file).
pub fn notebook(app: &AppHandle) -> Option<WebviewWindow> {
    find(app, |w| w.single.is_none() && !w.closing.is_allowed()).into_iter().next()
}

/// The window that edits `file` on its own, if one is open.
pub fn for_file(app: &AppHandle, file: &Path) -> Option<WebviewWindow> {
    let own = |w: &WindowInfo| w.single.as_ref().is_some_and(|s| s.file == file) && !w.closing.is_allowed();
    find(app, own).into_iter().next()
}

pub fn focused(app: &AppHandle) -> Option<WebviewWindow> {
    all(app).into_iter().find(|w| w.is_focused().unwrap_or(false))
}

pub fn bring_up(window: &WebviewWindow) -> tauri::Result<()> {
    // One whose page is still loading comes up by itself.
    if window.state::<Desktop>().headless || !(window.is_visible()? || window.is_minimized()?) {
        return Ok(());
    }
    window.unminimize()?;
    window.set_focus()
}

fn work_area(monitor: &Monitor) -> Rect {
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let position = area.position.to_logical::<f64>(scale);
    let size = area.size.to_logical::<f64>(scale);
    Rect { x: position.x, y: position.y, width: size.width, height: size.height }
}

/// The window's outer bounds, in logical pixels.
pub fn bounds(window: &WebviewWindow) -> tauri::Result<Rect> {
    let scale = window.scale_factor()?;
    let position = window.outer_position()?.to_logical::<f64>(scale);
    let size = window.outer_size()?.to_logical::<f64>(scale);
    Ok(Rect { x: position.x, y: position.y, width: size.width, height: size.height })
}

fn set_bounds(window: &WebviewWindow, to: Rect) -> tauri::Result<()> {
    let scale = window.scale_factor()?;
    let (outer, inner) = (window.outer_size()?, window.inner_size()?);
    let frame = LogicalSize::new(
        f64::from(outer.width.saturating_sub(inner.width)) / scale,
        f64::from(outer.height.saturating_sub(inner.height)) / scale,
    );
    window.set_size(LogicalSize::new(to.width - frame.width, to.height - frame.height))?;
    window.set_position(LogicalPosition::new(to.x, to.y))
}

/// The usable part of the screen the pointer is on: below the menu bar, clear of the Dock or taskbar.
fn pointer_area(app: &AppHandle) -> tauri::Result<Rect> {
    let pointer = app.cursor_position().ok().and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten());
    let screen = match pointer {
        Some(monitor) => Some(monitor),
        None => app.primary_monitor()?,
    };
    Ok(screen.map_or(Rect { x: 0.0, y: 0.0, width: 1280.0, height: 800.0 }, |monitor| work_area(&monitor)))
}

/// Where a window for one file goes, with `open` of them there already: in the middle of `area`, a step further for
/// each.
fn place_file_window(area: Rect, open: usize) -> Rect {
    let (width, height) = (FILE_SIZE.0.min(area.width), FILE_SIZE.1.min(area.height));
    #[allow(clippy::cast_precision_loss, reason = "a small number")]
    let step = FILE_STEP.0 * (open % FILE_STEP.1) as f64 - 3.0 * FILE_STEP.0;
    let along = |start: f64, room: f64, size: f64| {
        (start + (((room - size) / 2.0).round() + step).max(0.0)).min(start + room - size)
    };
    Rect { x: along(area.x, area.width, width), y: along(area.y, area.height, height), width, height }
}

/// The page's own address: `tauri://localhost` on macOS and Linux, `http://tauri.localhost` on Windows.
fn is_own_page(url: &tauri::Url) -> bool {
    url.scheme() == "tauri" || (cfg!(windows) && url.host_str() == Some("tauri.localhost"))
}

/// The page for a window: the notebook's, or with `file` one that edits that Markdown file on its own.
fn page_for(file: Option<&Path>) -> String {
    let Some(file) = file else { return "index.html".into() };
    let file = file.to_string_lossy();
    format!(
        "index.html?file={}",
        percent_encoding::utf8_percent_encode(&file, percent_encoding::NON_ALPHANUMERIC)
    )
}

/// Makes a notebook window, or with `file` one that edits that Markdown file on its own. It stays hidden until its page has
/// loaded, so nobody sees it empty.
pub fn create(app: &AppHandle, file: Option<&Path>) -> tauri::Result<WebviewWindow> {
    let desktop = app.state::<Desktop>();
    let headless = desktop.headless;
    let saved = *lock(&desktop.memory.last);
    let area = pointer_area(app)?;
    let place = if file.is_some() {
        place_file_window(area, lock(&desktop.windows).iter().filter(|(_, w)| w.single.is_some()).count())
    } else {
        let areas: Vec<Rect> = app.available_monitors()?.iter().map(work_area).collect();
        place_window(saved.map(|w| w.rect()), &areas, area, MIN_SIZE)
    };
    let maximized = file.is_none() && saved.is_some_and(|w| w.maximized);

    let count = desktop.window_count.fetch_add(1, Ordering::SeqCst);
    let label = format!("{}-{}", if file.is_some() { "file" } else { "notebook" }, count + 1);
    let info = WindowInfo { single: file.map(|f| Arc::new(SingleFile::new(f))), ..WindowInfo::default() };
    lock(&desktop.windows).push((label.clone(), info));

    let platform = match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    };
    // Only the first window brings the old app's settings along: the next would bring back what that one used up.
    let imported = if count == 0 { electron_import::old_storage(&desktop.folder) } else { BTreeMap::new() };
    let host = json!({ "platform": platform, "files": media::base(), "imported": imported });
    let (links, for_navigation) = (app.clone(), app.clone());
    let downloads = Downloads::default();

    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(page_for(file).into()))
        .title("Puffinote")
        .position(place.x, place.y)
        .inner_size(place.width, place.height)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .visible(false)
        .initialization_script(include_str!("bridge.js").replace("__HOST__", &host.to_string()))
        .initialization_script(if headless { HEADLESS_VIEW } else { "" })
        .initialization_script(if headless { HEADLESS_PICKER } else { "" })
        // Files are dropped on the page (pictures in a note, files in the tree), not on the window.
        .disable_drag_drop_handler()
        .enable_clipboard_access()
        // Links in notes open in the browser, never inside the app.
        .on_navigation(move |url| {
            let own = is_own_page(url);
            if !own {
                open_link(&for_navigation, url.as_str());
            }
            own
        })
        .on_new_window(move |url, _| {
            open_link(&links, url.as_str());
            NewWindowResponse::Deny
        })
        .on_download(move |webview, event| downloads.handle(&webview, event))
        .on_page_load(move |window, load| {
            if load.event() == PageLoadEvent::Finished {
                on_loaded(&window, maximized);
            }
        });
    if headless {
        builder = builder.focused(false);
    }
    if desktop.own_profile {
        builder = own_storage(builder, &desktop.folder);
    }
    #[cfg(target_os = "macos")]
    {
        // The page draws its own title bar under the traffic lights, in the app's colours.
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .accept_first_mouse(false);
    }
    let window = builder.build().inspect_err(|_| forget(&desktop, &label))?;
    #[cfg(target_os = "macos")]
    {
        crate::mac::keep_awake(&window)?;
        crate::mac::stay_quiet(&window)?;
    }
    // The page's background (`--pn-bg`), so a resize or a slow first paint doesn't flash.
    let dark = window.theme()? == tauri::Theme::Dark;
    let background = if dark { Color(0x1e, 0x1e, 0x1e, 0xff) } else { Color(0xff, 0xff, 0xff, 0xff) };
    window.set_background_color(Some(background))?;
    // Saved sizes include the frame, which the builder adds on Windows and Linux.
    if cfg!(not(target_os = "macos")) {
        set_bounds(&window, place)?;
    }
    let for_events = window.clone();
    window.on_window_event(move |event| on_window_event(&for_events, event));
    Ok(window)
}

type Builder<'a> = WebviewWindowBuilder<'a, Wry, AppHandle>;

/// The page's storage for a profile of its own, apart from the user's: named for the profile's folder.
#[cfg(target_os = "macos")]
fn own_storage<'a>(builder: Builder<'a>, folder: &Path) -> Builder<'a> {
    use sha2::{Digest, Sha256};
    let hash = Sha256::digest(folder.to_string_lossy().as_bytes());
    builder.profile_identifier(std::array::from_fn(|i| hash[i]))
}

#[cfg(not(target_os = "macos"))]
fn own_storage<'a>(builder: Builder<'a>, folder: &Path) -> Builder<'a> {
    builder.data_directory(folder.join("WebView"))
}

fn on_window_event(window: &WebviewWindow, event: &WindowEvent) {
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            ask_to_close(window);
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            if let Some(moved) = &window.state::<Desktop>().memory.moved {
                let _ = moved.send(window.label().into());
            }
        }
        WindowEvent::Focused(true) => show_menu(window.app_handle(), Some(window)),
        _ => {}
    }
}

/// The page has loaded, and has any old settings with it.
fn on_loaded(window: &WebviewWindow, maximized: bool) {
    let desktop = window.state::<Desktop>();
    let single = desktop.with(window.label(), |info| {
        (info.loaded, info.page_gone) = (true, false);
        info.single.is_some()
    });
    let app = window.app_handle().clone();
    std::thread::spawn(move || {
        // Once they are on the disk.
        std::thread::sleep(STORAGE_WAIT);
        electron_import::finish(&app.state::<Desktop>().folder);
    });
    if single == Some(false) {
        opening::send_folders(window);
    }
    #[cfg(debug_assertions)]
    if desktop.headless {
        crate::checks::listen(window.app_handle());
    }
    if desktop.headless || window.is_visible().unwrap_or(false) {
        return;
    }
    if maximized {
        let _ = window.maximize();
    }
    if let Err(e) = window.show().and_then(|()| window.set_focus()) {
        eprintln!("Could not show the window: {e}");
    }
}

/// The menu bar that holds a window's commands: the app's on macOS, its own elsewhere.
pub fn menu_bar(window: &WebviewWindow) -> Option<Menu<Wry>> {
    if cfg!(target_os = "macos") { window.app_handle().menu() } else { window.menu() }
}

/// Shows the menus that `window`'s page sent, or only the app's own.
pub fn show_menu(app: &AppHandle, window: Option<&WebviewWindow>) {
    let desktop = app.state::<Desktop>();
    let page = match window {
        // Until its page sends some, the menus stay as they are.
        Some(window) => match desktop.with(window.label(), |info| info.menu.clone()).flatten() {
            Some(page) => page,
            None => return,
        },
        None => Vec::new(),
    };
    let mac = cfg!(target_os = "macos");
    let automatic = !mac && updates::Prefs::load(&desktop.updates_file()).auto;
    let wanted = (window.map_or("", |w| w.label()).to_string(), menu::with_app_items(page, mac, automatic));
    let mut shown = lock(&desktop.shown_menu);
    if shown.as_ref() == Some(&wanted) {
        return;
    }
    let set = menu::build(app, &wanted.1).and_then(|menu| match window {
        Some(window) if !mac => window.set_menu(menu).map(drop),
        _ => app.set_menu(menu).map(drop),
    });
    match set {
        Ok(()) => *shown = Some(wanted),
        Err(e) => eprintln!("Could not show the menus: {e}"),
    }
}

/// How far a window is on its way out.
#[derive(Default)]
pub struct Closing {
    /// The page was asked, and hasn't said that it heard. A number per question.
    asked: Option<u32>,
    questions: u32,
    /// The page (or the user, for a page that doesn't answer) let the window go.
    allowed: bool,
}

impl Closing {
    /// The number of a new question, or None while the last one waits to be heard.
    fn ask(&mut self) -> Option<u32> {
        if self.asked.is_some() || self.allowed {
            return None;
        }
        self.questions += 1;
        self.asked = Some(self.questions);
        self.asked
    }

    pub fn answered(&mut self) {
        self.asked = None;
    }

    /// Was question `number` never heard?
    fn unheard(&mut self, number: u32) -> bool {
        !self.allowed && self.asked.take_if(|asked| *asked == number).is_some()
    }

    pub fn is_allowed(&self) -> bool {
        self.allowed
    }
}

/// Asks the page whether the window may close: it asks the user about unsaved notes, then answers `confirm_close` or
/// `cancel_close`.
pub fn ask_to_close(window: &WebviewWindow) {
    let desktop = window.state::<Desktop>();
    desktop.memory.remember(window);
    let asked = desktop.with(window.label(), |info| {
        // Nothing was typed into a page that never loaded, and one whose process ended can't save any more.
        if !info.loaded || info.page_gone {
            info.closing.allowed = true;
            return Err(());
        }
        Ok(info.closing.ask())
    });
    let number = match asked {
        Some(Ok(Some(number))) => number,
        Some(Err(())) => return destroy(window),
        _ => return,
    };
    tell_page(window, "closeRequested", &Value::Null);
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(CLOSE_ACK);
        let desktop = window.state::<Desktop>();
        if desktop.with(window.label(), |info| info.closing.unheard(number)) == Some(true) {
            offer_to_force(&window, &desktop);
        }
    });
}

/// The page is hung: the user may close the window anyway.
fn offer_to_force(window: &WebviewWindow, desktop: &Desktop) {
    let question = dialogs::Question {
        message: "Puffinote is not responding.",
        detail: "Closing now loses unsaved changes.",
        kind: MessageDialogKind::Warning,
        buttons: &["Wait", "Close Anyway"],
        cancel: 0,
    };
    if dialogs::ask(window.app_handle(), Some(window), question) == 0 {
        desktop.quitting.store(false, Ordering::SeqCst);
    } else {
        desktop.with(window.label(), |info| info.closing.allowed = true);
        destroy(window);
    }
}

/// The page let the window go: it is hidden, and has a moment to write what it keeps on its way out.
pub fn leave(window: &WebviewWindow) {
    window.state::<Desktop>().with(window.label(), |info| {
        info.closing.allowed = true;
        info.closing.answered();
    });
    let _ = window.hide();
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(LEAVE_WAIT);
        destroy(&window);
    });
}

/// Closes the window for good. One that is gone already stays gone. When the app ends with it, the page's storage gets
/// time to reach the disk first, out of sight; a Mac app that runs on needs no wait.
pub fn destroy(window: &WebviewWindow) {
    let desktop = window.state::<Desktop>();
    if cfg!(target_os = "macos") && !desktop.quitting.load(Ordering::SeqCst) {
        *lock(&desktop.settled_at) = Some(Instant::now() + STORAGE_WAIT);
        let _ = window.destroy();
        return;
    }
    let _ = window.hide();
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(STORAGE_WAIT);
        let _ = window.destroy();
    });
}

/// A window is gone.
pub fn gone(app: &AppHandle, label: &str) {
    if let Some(desktop) = app.try_state::<Desktop>() {
        stop_watching(&desktop, label);
        forget(&desktop, label);
    }
}

fn forget(desktop: &Desktop, label: &str) {
    lock(&desktop.windows).retain(|(known, _)| known != label);
}

pub fn stop_watching(desktop: &Desktop, label: &str) {
    let Some((root, _watch)) = desktop.with(label, |info| info.watching.take()).flatten() else { return };
    // The app's own saves in that folder needn't be known any more, unless another window still watches it.
    let watched =
        lock(&desktop.windows).iter().any(|(_, w)| w.watching.as_ref().is_some_and(|(r, _)| *r == root));
    if !watched {
        lock(&desktop.known).retain(|file, _| !paths::is_inside(&root, file));
    }
}

/// The page's process ended: the system was short of memory, say, or WebKit crashed. A window on its way out goes, since
/// there is no page left to ask about unsaved notes. Otherwise it would stay blank, so the user is told and the page loads
/// again; a headless run loads it without asking, and so does a window that never showed a page (on a very busy Mac the
/// process may not even start).
#[cfg(target_os = "macos")]
pub fn page_gone(webview: &tauri::Webview) {
    let app = webview.app_handle();
    let Some(window) = app.get_webview_window(webview.label()) else { return };
    let desktop = app.state::<Desktop>();
    stop_watching(&desktop, window.label());
    let quitting = desktop.quitting.load(Ordering::SeqCst);
    let state = desktop.with(window.label(), |info| {
        let leaving = quitting || info.closing.asked.is_some() || info.closing.allowed;
        let was_loaded = std::mem::take(&mut info.loaded);
        info.page_gone = true;
        info.closing.answered();
        (leaving, was_loaded)
    });
    let Some((leaving, was_loaded)) = state else { return };
    if leaving {
        return destroy(&window);
    }
    let ask = was_loaded && !desktop.headless;
    std::thread::spawn(move || recover(&window, ask));
}

#[cfg(target_os = "macos")]
fn recover(window: &WebviewWindow, ask: bool) {
    if ask {
        let question = dialogs::Question {
            message: "Puffinote’s window stopped working.",
            detail: "The page crashed. Changes that weren’t saved yet are lost; reloading opens the notebook again.",
            kind: MessageDialogKind::Warning,
            buttons: &["Reload", "Close Window"],
            cancel: 0,
        };
        if dialogs::ask(window.app_handle(), Some(window), question) == 1 {
            return destroy(window);
        }
    } else {
        // Not at once, so a process that keeps ending doesn't keep the Mac busy.
        std::thread::sleep(Duration::from_millis(500));
    }
    // A plain reload does nothing when no page was loaded yet.
    let single = window.state::<Desktop>().single(window.label());
    let page = format!("tauri://localhost/{}", page_for(single.as_ref().map(|s| s.file.as_path())));
    let page = tauri::Url::parse(&page).expect("the app's own address");
    if let Err(e) = window.navigate(page) {
        eprintln!("Could not load the page again: {e}");
    }
}

/// What the system's own title bar does on a double-click.
pub fn title_bar_double_click(window: &WebviewWindow) -> tauri::Result<()> {
    if window.is_fullscreen()? {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    match crate::mac::title_bar_action() {
        crate::mac::TitleBarAction::Minimize => return window.minimize(),
        crate::mac::TitleBarAction::Nothing => return Ok(()),
        crate::mac::TitleBarAction::Zoom => {}
    }
    if window.is_maximized()? { window.unmaximize() } else { window.maximize() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_for_files_step_down_and_right_and_stay_on_the_screen() {
        let area = Rect { x: 100.0, y: 25.0, width: 1600.0, height: 1200.0 };
        let first = place_file_window(area, 0);
        assert_eq!(first, Rect { x: 386.0, y: 91.0, width: 860.0, height: 900.0 });
        let second = place_file_window(area, 1);
        assert_eq!((second.x, second.y), (414.0, 119.0));
        assert_eq!(place_file_window(area, 8), first);
        let small = Rect { x: 0.0, y: 25.0, width: 800.0, height: 600.0 };
        assert_eq!(place_file_window(small, 7), small);
    }

    #[test]
    fn a_files_page_names_it_whatever_the_name() {
        assert_eq!(page_for(None), "index.html");
        assert_eq!(
            page_for(Some(Path::new("/a b/ü&#?.md"))),
            "index.html?file=%2Fa%20b%2F%C3%BC%26%23%3F%2Emd"
        );
    }

    #[test]
    fn a_close_is_asked_once_until_it_is_heard() {
        let mut closing = Closing::default();
        let first = closing.ask().unwrap();
        assert_eq!(closing.ask(), None);
        closing.answered();
        assert!(!closing.unheard(first));
        // Asked again after the user said Cancel, and an old timer doesn't speak for the new question.
        let second = closing.ask().unwrap();
        assert!(!closing.unheard(first) && closing.unheard(second));
        closing.allowed = true;
        assert_eq!(closing.ask(), None);
    }
}
