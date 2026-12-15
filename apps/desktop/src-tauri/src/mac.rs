//! What only macOS needs, where Tauri has no call for it.

use block2::RcBlock;
use objc2::ffi::class_replaceMethod;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{MainThreadMarker, msg_send, sel};
use objc2_app_kit::{
    NSAlert, NSApplication, NSControlStateValueOn, NSDocumentController, NSPasteboard,
    NSPasteboardTypeString, NSWindow, NSWindowButton, NSWindowDidExitFullScreenNotification,
    NSWindowDidResizeNotification,
};
use objc2_foundation::{
    NSDictionary, NSNotification, NSNotificationCenter, NSNumber, NSString, NSURL, NSUserDefaults, ns_string,
};
use std::collections::HashMap;
use std::path::Path;
use std::ptr::NonNull;
use std::sync::mpsc::channel;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, WebviewWindow};

use crate::dialogs::Question;
use crate::lock;

static APP: OnceLock<AppHandle> = OnceLock::new();

/// Quit from the Dock, logging out and shutting down all send `terminate:`, which would end the app before the page
/// has saved. It goes through the app's own Quit instead.
pub fn save_before_terminating(app: &AppHandle) {
    extern "C-unwind" fn terminate(_app: &AnyObject, _command: Sel, _sender: *mut AnyObject) {
        if let Some(app) = APP.get() {
            crate::quit(app);
        }
    }
    let Some(main_thread) = MainThreadMarker::new() else { return };
    if APP.set(app.clone()).is_err() {
        return;
    }
    let shared = NSApplication::sharedApplication(main_thread);
    let class: &AnyClass = AsRef::<AnyObject>::as_ref(&*shared).class();
    // SAFETY: `terminate:` takes the sender and returns nothing (`v@:@`), as the function above does. The class is
    // the one the window library made for this app.
    unsafe {
        let imp: Imp =
            std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject), Imp>(terminate);
        class_replaceMethod(std::ptr::from_ref(class).cast_mut(), sel!(terminate:), imp, c"v@:@".as_ptr());
    }
}

/// Quits as the Dock does, for the checks.
#[cfg(debug_assertions)]
pub fn terminate() {
    if let Some(main_thread) = MainThreadMarker::new() {
        NSApplication::sharedApplication(main_thread).terminate(None);
    }
}

/// Misspelled words are underlined, and nothing changes by itself, as in a browser. The web view would otherwise follow
/// the system's keyboard settings: no underlines, but straight quotes and words changed while typing. These are defaults
/// for this run only.
pub fn spell_as_a_browser_does() {
    let on = [ns_string!("WebContinuousSpellCheckingEnabled")];
    let off = [
        ns_string!("WebAutomaticSpellingCorrectionEnabled"),
        ns_string!("WebAutomaticQuoteSubstitutionEnabled"),
        ns_string!("WebAutomaticDashSubstitutionEnabled"),
        ns_string!("WebAutomaticTextReplacementEnabled"),
    ];
    let names: Vec<&NSString> = on.iter().chain(&off).copied().collect();
    let values: Vec<_> = names.iter().map(|name| NSNumber::new_bool(on.contains(name))).collect();
    let defaults = NSDictionary::from_retained_objects(&names, &values);
    // SAFETY: every value is a number, which a defaults domain may hold.
    unsafe {
        let _: () = msg_send![&*NSUserDefaults::standardUserDefaults(), registerDefaults: &*defaults];
    }
}

/// What a double-click on a title bar does on this Mac (System Settings > Desktop & Dock).
#[derive(Debug, PartialEq)]
pub enum TitleBarAction {
    Zoom,
    Minimize,
    Nothing,
}

pub fn title_bar_action() -> TitleBarAction {
    let action = NSUserDefaults::standardUserDefaults().stringForKey(ns_string!("AppleActionOnDoubleClick"));
    match action.map(|a| a.to_string()).as_deref() {
        Some("Minimize") => TitleBarAction::Minimize,
        Some("None") => TitleBarAction::Nothing,
        _ => TitleBarAction::Zoom,
    }
}

/// Does `act` with the window itself, on the main thread.
fn with_native(
    window: &WebviewWindow,
    act: impl FnOnce(&NSWindow, MainThreadMarker) + Send + 'static,
) -> tauri::Result<()> {
    let target = window.clone();
    window.run_on_main_thread(move || {
        let (Ok(pointer), Some(main_thread)) = (target.ns_window(), MainThreadMarker::new()) else { return };
        // SAFETY: Tauri's window is an NSWindow that lives as long as `target`, and this is the main thread.
        act(unsafe { &*pointer.cast::<NSWindow>() }, main_thread);
    })
}

/// Keeps the page at full speed while its window is hidden, minimised or covered, as the Electron versions did: WebKit
/// would run its timers late, and autosave with them. WebKit has no public call for it, so this asks first whether it is
/// there.
pub fn keep_awake(window: &WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| {
        // SAFETY: Tauri hands over its WKWebView on the main thread. Each setter takes the type passed here.
        unsafe {
            let view = &*webview.inner().cast::<objc2_web_kit::WKWebView>();
            let settings = view.configuration().preferences();
            if msg_send![&settings, respondsToSelector: sel!(_setHiddenPageDOMTimerThrottlingEnabled:)] {
                let _: () = msg_send![&settings, _setHiddenPageDOMTimerThrottlingEnabled: false];
            }
            if msg_send![&settings, respondsToSelector: sel!(_setAppNapEnabled:)] {
                let _: () = msg_send![&settings, _setAppNapEnabled: false];
            }
        }
    })
}

/// A key that does nothing in the page makes no sound: macOS would beep when it reaches the window.
pub fn stay_quiet(window: &WebviewWindow) -> tauri::Result<()> {
    extern "C-unwind" fn nothing(_window: &AnyObject, _command: Sel, _event: Sel) {}
    with_native(window, |native, _| {
        let class: &AnyClass = AsRef::<AnyObject>::as_ref(native).class();
        // SAFETY: `noResponderFor:` takes a selector and returns nothing (`v@::`), as the function above does. The
        // class is the window library's own.
        unsafe {
            let imp: Imp = std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel, Sel), Imp>(nothing);
            class_replaceMethod(
                std::ptr::from_ref(class).cast_mut(),
                sel!(noResponderFor:),
                imp,
                c"v@::".as_ptr(),
            );
        }
    })
}

/// The dot in the close button of a window with unsaved changes.
pub fn set_edited(window: &WebviewWindow, edited: bool) -> tauri::Result<()> {
    let label = window.label().to_string();
    with_native(window, move |native, _| {
        native.setDocumentEdited(edited);
        // AppKit moves the buttons back to its own place when the title changes.
        place_lights(native, &label);
    })
}

/// How tall each window's title bar is, by label.
static TITLE_BARS: Mutex<Option<HashMap<String, f64>>> = Mutex::new(None);

/// Centres the traffic lights in a title bar this tall, as far in from the left as they are from the top, and keeps them
/// there when the window changes.
pub fn centre_lights(window: &WebviewWindow, height: f64) -> tauri::Result<()> {
    let label = window.label().to_string();
    with_native(window, move |native, _| {
        let known = lock(&TITLE_BARS).get_or_insert_default().insert(label.clone(), height).is_some();
        place_lights(native, &label);
        if !known {
            follow(native, label);
        }
    })
}

/// Places the buttons again whenever AppKit has laid the title bar out anew. The window library's windows live until the
/// app ends or are closed for good, and a closed one sends nothing more.
fn follow(window: &NSWindow, label: String) {
    let again = RcBlock::new(move |note: NonNull<NSNotification>| {
        // SAFETY: the notification is valid during this call, and only windows send these two.
        let window = unsafe { note.as_ref().object().map(|w| Retained::cast_unchecked::<NSWindow>(w)) };
        if let Some(window) = window {
            place_lights(&window, &label);
        }
    });
    // SAFETY: both names are AppKit's own, and the block takes the notification they send on the main thread.
    unsafe {
        let center = NSNotificationCenter::defaultCenter();
        for name in [NSWindowDidResizeNotification, NSWindowDidExitFullScreenNotification] {
            let _watching =
                center.addObserverForName_object_queue_usingBlock(Some(name), Some(window), None, &again);
        }
    }
}

fn place_lights(window: &NSWindow, label: &str) {
    let Some(height) = lock(&TITLE_BARS).as_ref().and_then(|bars| bars.get(label).copied()) else { return };
    // In full screen they are in the menu bar's strip, which AppKit lays out.
    if window.styleMask().contains(objc2_app_kit::NSWindowStyleMask::FullScreen) {
        return;
    }
    let kinds = [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton];
    let buttons: Vec<_> = kinds.iter().filter_map(|kind| window.standardWindowButton(*kind)).collect();
    let [close, minimize, ..] = buttons.as_slice() else { return };
    // SAFETY: the buttons and the bar around them belong to the window above.
    let Some(bar) = (unsafe { close.superview().and_then(|view| view.superview()) }) else { return };
    let mut frame = bar.frame();
    frame.size.height = height;
    frame.origin.y = window.frame().size.height - height;
    bar.setFrame(frame);
    let step = minimize.frame().origin.x - close.frame().origin.x;
    // The buttons are about 14 points tall.
    let mut left = ((height - 14.0) / 2.0).round() + 6.0;
    for button in &buttons {
        let mut origin = button.frame().origin;
        origin.x = left;
        origin.y = (height - button.frame().size.height) / 2.0;
        button.setFrameOrigin(origin);
        left += step;
    }
}

/// Where the middle of the close button is, from the top left of the window, for the checks.
#[cfg(debug_assertions)]
pub fn lights(window: &WebviewWindow) -> Option<(f64, f64)> {
    let (sender, found) = channel();
    with_native(window, move |native, _| {
        let middle = native.standardWindowButton(NSWindowButton::CloseButton).map(|button| {
            let place = button.convertRect_toView(button.bounds(), None);
            let from_top = native.frame().size.height - place.origin.y - place.size.height / 2.0;
            (place.origin.x + place.size.width / 2.0, from_top)
        });
        let _ = sender.send(middle);
    })
    .ok()?;
    found.recv().ok().flatten()
}

pub fn add_recent(app: &AppHandle, path: &Path) {
    let path = path.to_path_buf();
    let _ = app.run_on_main_thread(move || {
        let Some(main_thread) = MainThreadMarker::new() else { return };
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        NSDocumentController::sharedDocumentController(main_thread).noteNewRecentDocumentURL(&url);
    });
}

pub fn clipboard_text() -> String {
    // SAFETY: the type is AppKit's own.
    let text = NSPasteboard::generalPasteboard().stringForType(unsafe { NSPasteboardTypeString });
    text.map(|t| t.to_string()).unwrap_or_default()
}

/// Shows a question with a tick under its text, over `parent`, and waits for the answer. Never on the main thread.
pub fn ask_with_checkbox(
    app: &AppHandle,
    parent: Option<&WebviewWindow>,
    question: Question<'_>,
    label: &str,
    on: bool,
) -> (usize, bool) {
    /// What AppKit answers for the first button; the next ones follow.
    const FIRST: isize = 1000;
    let (sender, answer) = channel();
    let words = [question.message, question.detail, label].map(String::from);
    let buttons: Vec<String> = question.buttons.iter().map(|b| (*b).into()).collect();
    let parent = parent.cloned();
    let shown = app.run_on_main_thread(move || {
        let Some(main_thread) = MainThreadMarker::new() else { return };
        let [message, detail, label] = words.map(|w| NSString::from_str(&w));
        let alert = NSAlert::new(main_thread);
        alert.setMessageText(&message);
        alert.setInformativeText(&detail);
        for button in &buttons {
            alert.addButtonWithTitle(&NSString::from_str(button));
        }
        alert.setShowsSuppressionButton(true);
        if let Some(tick) = alert.suppressionButton() {
            tick.setTitle(&label);
            tick.setState(isize::from(on));
        }
        let answered = alert.clone();
        let done = move |pressed: isize| {
            let on = answered.suppressionButton().is_some_and(|tick| tick.state() == NSControlStateValueOn);
            let _ = sender.send((pressed - FIRST, on));
        };
        let native = parent.as_ref().and_then(|p| p.ns_window().ok());
        match native {
            Some(pointer) => {
                let done = RcBlock::new(done);
                // SAFETY: Tauri's window is an NSWindow that lives as long as `parent`, and this is the main thread.
                let window = unsafe { &*pointer.cast::<NSWindow>() };
                alert.beginSheetModalForWindow_completionHandler(window, Some(&done));
            }
            None => done(alert.runModal()),
        }
    });
    let pressed = shown.ok().and_then(|()| answer.recv().ok());
    let Some((button, on)) = pressed else { return (question.cancel, on) };
    (usize::try_from(button).ok().filter(|b| *b < question.buttons.len()).unwrap_or(question.cancel), on)
}

/// Gives this run a clipboard of its own, so a check can copy and paste without touching the user's.
#[cfg(debug_assertions)]
pub fn keep_off_the_clipboard() {
    use objc2::ClassType;
    type Named = extern "C-unwind" fn(&AnyClass, Sel, &NSString) -> *mut NSPasteboard;
    static REAL: OnceLock<Named> = OnceLock::new();
    static OWN_NAME: OnceLock<String> = OnceLock::new();

    fn own() -> *mut NSPasteboard {
        let name =
            NSString::from_str(OWN_NAME.get_or_init(|| format!("puffinote-check-{}", std::process::id())));
        REAL.get().expect("set below")(NSPasteboard::class(), sel!(pasteboardWithName:), &name)
    }
    extern "C-unwind" fn general(_class: &AnyClass, _command: Sel) -> *mut NSPasteboard {
        own()
    }
    extern "C-unwind" fn named(class: &AnyClass, command: Sel, name: &NSString) -> *mut NSPasteboard {
        // SAFETY: the name is AppKit's own.
        if name == unsafe { objc2_app_kit::NSPasteboardNameGeneral } {
            return own();
        }
        REAL.get().expect("set below")(class, command, name)
    }
    let class = NSPasteboard::class();
    let method = class.class_method(sel!(pasteboardWithName:)).expect("NSPasteboard has it");
    // SAFETY: the three functions have the types of the methods they stand for (`@@:`, `@@:@`), and nothing has used
    // the clipboard yet.
    unsafe {
        let real = std::mem::transmute::<Imp, Named>(method.implementation());
        assert!(REAL.set(real).is_ok(), "only once");
        let meta = std::ptr::from_ref(class.metaclass()).cast_mut();
        let named = std::mem::transmute::<Named, Imp>(named);
        let general =
            std::mem::transmute::<extern "C-unwind" fn(&AnyClass, Sel) -> *mut NSPasteboard, Imp>(general);
        class_replaceMethod(meta, sel!(pasteboardWithName:), named, c"@@:@".as_ptr());
        class_replaceMethod(meta, sel!(generalPasteboard), general, c"@@:".as_ptr());
    }
}
