//! How automated checks drive a headless run (debug builds only): each line on stdin is a request,
//! `{"id":1,"op":"eval","window":"notebook-1","arg":"1+1"}`, and each line on stdout its answer, `{"id":1,"value":2}`.
//! Without a window, the oldest one answers.

use serde_json::{Value, json};
use std::io::{BufRead, Write, stdin, stdout};
use std::path::PathBuf;
use std::sync::Once;
use std::sync::atomic::{AtomicU32, Ordering};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{Desktop, menu, opening, run_menu_item, updates, window};

fn answer(id: &Value, result: Result<Value, String>) {
    let line = match result {
        Ok(value) => json!({ "id": id, "value": value }),
        Err(error) => json!({ "id": id, "error": error }),
    };
    let mut out = stdout().lock();
    let _ = writeln!(out, "{line}").and_then(|()| out.flush());
}

/// How many times a page has loaded, in any window.
static LOADS: AtomicU32 = AtomicU32::new(0);

/// Reads requests until stdin closes, which ends the run, so a check that dies leaves no app behind. Called when a
/// page has loaded: the web view drops the answers to scripts it is sent before that.
pub fn listen(app: &AppHandle) {
    LOADS.fetch_add(1, Ordering::SeqCst);
    static STARTED: Once = Once::new();
    STARTED.call_once(|| {
        let app = app.clone();
        std::thread::spawn(move || {
            for line in stdin().lock().lines().map_while(Result::ok) {
                handle(&app, &serde_json::from_str(&line).unwrap_or_default());
            }
            app.exit(0);
        });
    });
}

fn handle(app: &AppHandle, request: &Value) {
    let id = request["id"].clone();
    let arg = &request["arg"];
    let op = request["op"].as_str().unwrap_or_default();
    let target = match request["window"].as_str() {
        Some(label) => app.get_webview_window(label),
        None => window::all(app).into_iter().next(),
    };
    if let Some(result) = app_op(app, op, arg) {
        return answer(&id, result);
    }
    let Some(window) = target else { return answer(&id, Err("No window.".into())) };
    match op {
        "eval" => {
            let reply_id = id.clone();
            let sent = window.eval_with_callback(arg.as_str().unwrap_or_default(), move |json| {
                answer(&reply_id, Ok(serde_json::from_str(&json).unwrap_or_default()));
            });
            if let Err(e) = sent {
                answer(&id, Err(e.to_string()));
            }
        }
        "close" => answer(&id, window.close().map(|()| Value::Null).map_err(|e| e.to_string())),
        #[cfg(target_os = "macos")]
        _ => mac::handle(&window, op, arg, id),
        #[cfg(not(target_os = "macos"))]
        _ => answer(&id, Err(format!("Unknown op {op}."))),
    }
}

/// What needs no window.
fn app_op(app: &AppHandle, op: &str, arg: &Value) -> Option<Result<Value, String>> {
    let desktop = app.state::<Desktop>();
    let text = arg.as_str().unwrap_or_default();
    let paths = |v: &Value| -> Vec<String> { serde_json::from_value(v.clone()).unwrap_or_default() };
    let done = Ok(Value::Null);
    Some(match op {
        // As a click does: the system flips the tick, then the app hears about it. An item that is off can't be clicked.
        "click" => {
            let item = full_id(app, text).and_then(|id| Some((find(app, &id)?, id)));
            match item {
                Some((item, id)) if is_enabled(&item) => {
                    if let Some(tick) = item.as_check_menuitem() {
                        let _ = tick.is_checked().and_then(|on| tick.set_checked(!on));
                    }
                    run_menu_item(app, &id);
                    Ok(json!(true))
                }
                _ => Ok(json!(false)),
            }
        }
        "checked" => {
            let item = full_id(app, text).and_then(|id| menu::checkbox(&app.menu()?, &id));
            Ok(json!(item.and_then(|item| item.is_checked().ok())))
        }
        "menu" => menu_labels(app),
        "loads" => Ok(json!(LOADS.load(Ordering::SeqCst))),
        "windows" => Ok(window::all(app).iter().map(describe).collect()),
        "log" => Ok(desktop.dialogs.read()),
        "answer" => {
            desktop.dialogs.answer_next(arg.clone());
            done
        }
        "release" => {
            let url = format!("https://github.com/gridlocdev/puffinote/releases/tag/v{text}");
            desktop.dialogs.set_release(updates::Release { version: text.into(), url });
            done
        }
        "daily-check" => {
            updates::check(app, false);
            done
        }
        // As Finder, a second start and the Dock do.
        "open" => {
            opening::open_from_system(app, paths(arg).into_iter().map(PathBuf::from).collect());
            done
        }
        "start-again" => {
            opening::second_instance(app, paths(&arg["args"]), arg["cwd"].as_str().unwrap_or("/").into());
            done
        }
        #[cfg(target_os = "macos")]
        "reopen" => {
            opening::reopen(app);
            done
        }
        #[cfg(target_os = "macos")]
        "terminate" => {
            app.run_on_main_thread(crate::mac::terminate).map(|()| Value::Null).map_err(|e| e.to_string())
        }
        _ => return None,
    })
}

/// A command's item in the menu bar that is shown: `shell.save` is `notebook-1:shell.save`.
fn full_id(app: &AppHandle, command: &str) -> Option<String> {
    if command.starts_with("app:") {
        return Some(command.into());
    }
    let shown = crate::lock(&app.state::<Desktop>().shown_menu).as_ref()?.0.clone();
    Some(format!("{shown}:{command}"))
}

fn find(app: &AppHandle, id: &str) -> Option<tauri::menu::MenuItemKind<tauri::Wry>> {
    app.menu()?.items().ok()?.iter().filter_map(|m| m.as_submenu()).find_map(|m| m.get(id))
}

fn is_enabled(item: &tauri::menu::MenuItemKind<tauri::Wry>) -> bool {
    let plain = item.as_menuitem().and_then(|i| i.is_enabled().ok());
    plain.or_else(|| item.as_check_menuitem().and_then(|i| i.is_enabled().ok())).unwrap_or(false)
}

/// The menu bar: each menu's label with its items' labels.
fn menu_labels(app: &AppHandle) -> Result<Value, String> {
    use tauri::menu::MenuItemKind;
    let label = |item: &MenuItemKind<tauri::Wry>| match item {
        MenuItemKind::MenuItem(i) => i.text(),
        MenuItemKind::Submenu(i) => i.text(),
        MenuItemKind::Predefined(i) => i.text(),
        MenuItemKind::Check(i) => i.text(),
        MenuItemKind::Icon(i) => i.text(),
    };
    let menus = app.menu().ok_or("No menu.")?.items().map_err(|e| e.to_string())?;
    let bar = menus.iter().filter_map(|m| m.as_submenu()).map(|menu| {
        let items = menu.items()?.iter().map(label).collect::<tauri::Result<Vec<_>>>()?;
        Ok(json!({ "menu": menu.text()?, "items": items }))
    });
    bar.collect::<tauri::Result<Vec<_>>>().map(Value::from).map_err(|e| e.to_string())
}

fn describe(window: &WebviewWindow) -> Value {
    let single = window.state::<Desktop>().single(window.label());
    let place = window::bounds(window).ok();
    #[cfg(target_os = "macos")]
    let (lights, edited) = (crate::mac::lights(window), mac::is_edited(window));
    #[cfg(not(target_os = "macos"))]
    let (lights, edited) = (None::<(f64, f64)>, false);
    json!({
        "label": window.label(),
        "title": window.title().unwrap_or_default(),
        "visible": window.is_visible().unwrap_or(true),
        "file": single.map(|s| s.file.clone()),
        "place": place.map(|p| [p.x, p.y, p.width, p.height]),
        "lights": lights,
        "edited": edited,
    })
}

#[cfg(target_os = "macos")]
mod mac {
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, NSObject};
    use objc2::{AnyThread, DefinedClass, Message, define_class, msg_send, sel};
    use objc2_app_kit::{
        NSBitmapImageFileType, NSBitmapImageRep, NSEvent, NSEventModifierFlags, NSEventType, NSImage,
        NSPasteboard, NSPasteboardTypeHTML, NSPasteboardTypePNG, NSPasteboardTypeString, NSResponder,
        NSWindow,
    };
    use objc2_foundation::{NSArray, NSData, NSDictionary, NSError, NSPoint, NSRange, NSString, NSURL};
    use objc2_web_kit::WKWebView;
    use serde_json::{Value, json};
    use std::cell::RefCell;
    use std::sync::mpsc::channel;
    use tauri::WebviewWindow;

    use super::answer;

    type Outcome = Result<Value, String>;

    pub fn is_edited(window: &WebviewWindow) -> bool {
        let (sender, edited) = channel();
        let target = window.clone();
        let asked = window.run_on_main_thread(move || {
            // SAFETY: Tauri's window is an NSWindow that lives as long as `target`, and this is the main thread.
            let native = target.ns_window().map(|p| unsafe { (*p.cast::<NSWindow>()).isDocumentEdited() });
            let _ = sender.send(native.unwrap_or(false));
        });
        asked.is_ok() && edited.recv().unwrap_or(false)
    }

    pub fn handle(window: &WebviewWindow, op: &str, arg: &Value, id: Value) {
        let act: fn(&WKWebView, &NSWindow, &Value) -> Outcome = match op {
            "snapshot" => return snapshot(window, id, arg.as_str().unwrap_or_default().into()),
            "key" => key,
            "mouse" => mouse,
            "compose" => compose,
            "edit" => edit,
            "clipboard" => clipboard,
            "drag" => drag,
            "crash" => end_page,
            "shown" => shown,
            _ => return answer(&id, Err(format!("Unknown op {op}."))),
        };
        let (arg, reply_id) = (arg.clone(), id.clone());
        let asked = window.with_webview(move |webview| {
            // SAFETY: Tauri hands over its WKWebView on the main thread, inside its window.
            let view = unsafe { &*webview.inner().cast::<WKWebView>() };
            let result =
                view.window().ok_or("No window.".to_string()).and_then(|native| act(view, &native, &arg));
            answer(&reply_id, result);
        });
        if let Err(e) = asked {
            answer(&id, Err(e.to_string()));
        }
    }

    /// Whether anything of this app is on the screen, also windows Tauri doesn't know of.
    fn shown(view: &WKWebView, _: &NSWindow, _: &Value) -> Outcome {
        let app = objc2_app_kit::NSApplication::sharedApplication(objc2::MainThreadOnly::mtm(view));
        Ok(json!(app.windows().iter().any(|w| w.isVisible())))
    }

    /// Presses a key as the keyboard does: `{ code, text, plain, mods: "cmd+shift" }`. The page gets it first; with ⌘ or ⌃
    /// the menu bar is next.
    fn key(view: &WKWebView, native: &NSWindow, arg: &Value) -> Outcome {
        let mut flags = NSEventModifierFlags::empty();
        for (name, flag) in [
            ("cmd", NSEventModifierFlags::Command),
            ("shift", NSEventModifierFlags::Shift),
            ("alt", NSEventModifierFlags::Option),
            ("ctrl", NSEventModifierFlags::Control),
            ("fn", NSEventModifierFlags::Function),
        ] {
            if arg["mods"].as_str().unwrap_or_default().split('+').any(|m| m == name) {
                flags |= flag;
            }
        }
        let responder: &NSResponder = view;
        native.makeFirstResponder(Some(responder));
        let text = NSString::from_str(arg["text"].as_str().unwrap_or_default());
        let plain = NSString::from_str(arg["plain"].as_str().or(arg["text"].as_str()).unwrap_or_default());
        let code = u16::try_from(arg["code"].as_u64().unwrap_or(0)).unwrap_or(0);
        let mut taken = false;
        for kind in [NSEventType::KeyDown, NSEventType::KeyUp] {
            let event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
                kind, NSPoint::ZERO, flags, 0.0, native.windowNumber(), None, &text, &plain, false, code,
            );
            let event = event.ok_or("No event.")?;
            let equivalent = flags.intersects(NSEventModifierFlags::Command | NSEventModifierFlags::Control);
            if kind == NSEventType::KeyDown && equivalent {
                taken = native.performKeyEquivalent(&event);
                if taken {
                    continue;
                }
            }
            if kind == NSEventType::KeyDown { responder.keyDown(&event) } else { responder.keyUp(&event) }
        }
        Ok(json!(taken))
    }

    /// Clicks the page as the mouse does: `{ x, y, count }`. A script's click isn't a user's, so it can't open a link or copy.
    fn mouse(view: &WKWebView, native: &NSWindow, arg: &Value) -> Outcome {
        let number = |name: &str| arg[name].as_f64().ok_or("No place.");
        let at = view.convertPoint_toView(NSPoint::new(number("x")?, number("y")?), None);
        let responder: &NSResponder = view;
        for click in 1..=arg["count"].as_i64().unwrap_or(1) {
            for kind in [NSEventType::LeftMouseDown, NSEventType::LeftMouseUp] {
                let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
                    kind, at, NSEventModifierFlags::empty(), 0.0, native.windowNumber(), None, 0, isize::try_from(click).unwrap_or(1), 1.0,
                );
                let event = event.ok_or("No event.")?;
                if kind == NSEventType::LeftMouseDown {
                    responder.mouseDown(&event)
                } else {
                    responder.mouseUp(&event)
                }
            }
        }
        Ok(Value::Null)
    }

    /// Cut, Copy or Paste from the Edit menu. The menu sends them to the window in front, which a headless run has none of,
    /// so this sends them to the page.
    fn edit(view: &WKWebView, native: &NSWindow, arg: &Value) -> Outcome {
        let responder: &NSResponder = view;
        native.makeFirstResponder(Some(responder));
        let action = match arg.as_str() {
            Some("cut") => sel!(cut:),
            Some("copy") => sel!(copy:),
            Some("paste") => sel!(paste:),
            _ => return Err("No such item.".into()),
        };
        // SAFETY: each takes the sender, which may be missing.
        Ok(json!(unsafe { responder.tryToPerform_with(action, None) }))
    }

    /// Writes as an input method does: `{ marked: "にほ" }` shows text that isn't settled, `{ insert: "日本" }` settles it.
    fn compose(view: &WKWebView, native: &NSWindow, arg: &Value) -> Outcome {
        /// NSNotFound: at the caret, or over the marked text.
        const HERE: NSRange = NSRange { location: isize::MAX as usize, length: 0 };
        let responder: &NSResponder = view;
        native.makeFirstResponder(Some(responder));
        // SAFETY: a WKWebView is an NSTextInputClient, and these are its methods with the types it takes.
        unsafe {
            if let Some(text) = arg["marked"].as_str() {
                let text = NSString::from_str(text);
                let end = NSRange { location: text.length(), length: 0 };
                let _: () =
                    msg_send![view, setMarkedText: &*text, selectedRange: end, replacementRange: HERE];
            }
            if let Some(text) = arg["insert"].as_str() {
                let text = NSString::from_str(text);
                let _: () = msg_send![view, insertText: &*text, replacementRange: HERE];
            }
        }
        Ok(Value::Null)
    }

    /// Fills this run's own clipboard, `{ text, html, png: <file> }`, or with null tells what is on it.
    fn clipboard(_: &WKWebView, _: &NSWindow, arg: &Value) -> Outcome {
        let board = NSPasteboard::generalPasteboard();
        if !board.name().to_string().starts_with("puffinote-check-") {
            return Err("This would be the user's clipboard.".into());
        }
        // SAFETY: the types are AppKit's own.
        let (text, html, png) =
            unsafe { (NSPasteboardTypeString, NSPasteboardTypeHTML, NSPasteboardTypePNG) };
        if arg.is_null() {
            let read = |kind| board.stringForType(kind).map(|s| s.to_string());
            let pictures = board
                .pasteboardItems()
                .map_or(0, |items| items.iter().filter(|item| item.dataForType(png).is_some()).count());
            return Ok(json!({ "text": read(text), "html": read(html), "pictures": pictures }));
        }
        board.clearContents();
        for (kind, name) in [(text, "text"), (html, "html")] {
            if let Some(value) = arg[name].as_str() {
                board.setString_forType(&NSString::from_str(value), kind);
            }
        }
        if let Some(file) = arg["png"].as_str() {
            let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
            board.setData_forType(Some(&NSData::with_bytes(&bytes)), png);
        }
        Ok(Value::Null)
    }

    struct Drag {
        board: Retained<NSPasteboard>,
        at: NSPoint,
        native: Retained<NSWindow>,
    }

    define_class!(
        /// Stands for files dragged from Finder (NSDraggingInfo).
        // SAFETY: NSObject may be subclassed, and this has no Drop of its own.
        #[unsafe(super(NSObject))]
        #[ivars = Drag]
        struct DraggedFiles;

        impl DraggedFiles {
            #[unsafe(method_id(draggingPasteboard))]
            fn board(&self) -> Retained<NSPasteboard> {
                self.ivars().board.clone()
            }
            #[unsafe(method_id(draggingDestinationWindow))]
            fn window(&self) -> Option<Retained<NSWindow>> {
                Some(self.ivars().native.clone())
            }
            #[unsafe(method(draggingLocation))]
            fn at(&self) -> NSPoint {
                self.ivars().at
            }
            #[unsafe(method(draggedImageLocation))]
            fn image_at(&self) -> NSPoint {
                self.ivars().at
            }
            #[unsafe(method(draggingSourceOperationMask))]
            fn operations(&self) -> usize {
                // Copy, link and generic, as Finder offers.
                1 | 2 | 4
            }
            #[unsafe(method(draggingSequenceNumber))]
            fn number(&self) -> isize {
                1
            }
            #[unsafe(method_id(draggingSource))]
            fn source(&self) -> Option<Retained<AnyObject>> {
                None
            }
            #[unsafe(method(numberOfValidItemsForDrop))]
            fn items(&self) -> isize {
                self.ivars().board.pasteboardItems().map_or(0, |i| i.count().cast_signed())
            }
            #[unsafe(method(setNumberOfValidItemsForDrop:))]
            fn set_items(&self, _count: isize) {}
            #[unsafe(method(draggingFormation))]
            fn formation(&self) -> isize {
                0
            }
            #[unsafe(method(setDraggingFormation:))]
            fn set_formation(&self, _formation: isize) {}
            /// Only for the pictures that move with the drag, which nothing here draws.
            #[unsafe(method(enumerateDraggingItemsWithOptions:forView:classes:searchOptions:usingBlock:))]
            fn each_item(
                &self,
                _options: usize,
                _view: Option<&AnyObject>,
                _classes: &AnyObject,
                _search: &AnyObject,
                _block: *mut AnyObject,
            ) {
            }
            #[unsafe(method(setAnimatesToDestination:))]
            fn set_animates(&self, _animates: bool) {}
            #[unsafe(method(setDropFormation:))]
            fn set_drop_formation(&self, _formation: isize) {}
        }
    );

    thread_local! {
        static DRAG: RefCell<Option<Retained<DraggedFiles>>> = const { RefCell::new(None) };
    }

    /// Drags files over the page as Finder does: `{ x, y, files }` (absolute paths) brings them in, `{}` moves them on,
    /// and `{ drop: true }` lets them go. The page decides in between whether it takes them.
    fn drag(view: &WKWebView, native: &NSWindow, arg: &Value) -> Outcome {
        if let Some(files) = arg["files"].as_array() {
            let number = |name: &str| arg[name].as_f64().ok_or("No place.");
            let at = view.convertPoint_toView(NSPoint::new(number("x")?, number("y")?), None);
            let board = NSPasteboard::pasteboardWithUniqueName();
            board.clearContents();
            let urls = files.iter().filter_map(|f| f.as_str());
            let urls: Vec<_> = urls.map(|f| NSURL::fileURLWithPath(&NSString::from_str(f))).collect();
            // SAFETY: an NSURL can be written to a pasteboard, and NSObject's `init` takes nothing.
            let dragged: Retained<DraggedFiles> = unsafe {
                let _: bool = msg_send![&*board, writeObjects: &*NSArray::from_retained_slice(&urls)];
                let this = DraggedFiles::alloc().set_ivars(Drag { board, at, native: native.retain() });
                msg_send![super(this), init]
            };
            DRAG.set(Some(dragged));
        }
        let drag = DRAG.with_borrow(Clone::clone).ok_or("Nothing is dragged.")?;
        // SAFETY: a WKWebView takes drags, and the object answers what a view asks of one.
        unsafe {
            if arg["drop"] == true {
                DRAG.set(None);
                let takes: bool = msg_send![view, prepareForDragOperation: &*drag];
                let dropped: bool = takes && msg_send![view, performDragOperation: &*drag];
                return Ok(json!(dropped));
            }
            let operation: usize = if arg["files"].is_array() {
                msg_send![view, draggingEntered: &*drag]
            } else {
                msg_send![view, draggingUpdated: &*drag]
            };
            Ok(json!(operation))
        }
    }

    /// Ends the page's process, as the system may on a busy Mac.
    fn end_page(view: &WKWebView, _: &NSWindow, _: &Value) -> Outcome {
        // SAFETY: the process is this view's own.
        let pid: i32 = unsafe { msg_send![view, _webProcessIdentifier] };
        // 0 and below would reach other processes.
        if pid <= 1 {
            return Err("The page has no process.".into());
        }
        let killed = std::process::Command::new("/bin/kill").args(["-9", &pid.to_string()]).status();
        killed.map(|_| Value::Null).map_err(|e| e.to_string())
    }

    /// Saves a PNG of the page, which the web view can draw without the window being on the screen.
    fn snapshot(window: &WebviewWindow, id: Value, file: std::path::PathBuf) {
        let reply_id = id.clone();
        let asked = window.with_webview(move |webview| {
            let done = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
                // SAFETY: WebKit passes an image or null, valid during this call, on the main thread.
                let png = unsafe { image.as_ref() }
                    .and_then(|image| image.TIFFRepresentation())
                    .and_then(|tiff| NSBitmapImageRep::imageRepWithData(&tiff))
                    .and_then(|rep| unsafe {
                        rep.representationUsingType_properties(
                            NSBitmapImageFileType::PNG,
                            &NSDictionary::new(),
                        )
                    });
                let saved = png.ok_or("No picture.".to_string()).and_then(|png| {
                    std::fs::write(&file, png.to_vec()).map(|()| Value::Null).map_err(|e| e.to_string())
                });
                answer(&reply_id, saved);
            });
            // SAFETY: Tauri hands over its WKWebView on the main thread.
            unsafe {
                let view = &*webview.inner().cast::<WKWebView>();
                view.takeSnapshotWithConfiguration_completionHandler(None, &done);
            }
        });
        if let Err(e) = asked {
            answer(&id, Err(e.to_string()));
        }
    }
}
