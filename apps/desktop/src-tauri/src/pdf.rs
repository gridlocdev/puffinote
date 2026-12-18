//! Export as PDF (PRD §10.5): a note's standalone HTML, laid out for print in a web view that is never shown, with scripts
//! off and nothing loaded from outside the document. The PDF gets an outline of the note's headings (`outline.rs`).

mod outline;

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
use objc2_app_kit::{
    NSBackingStoreType, NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob, NSWindow,
    NSWindowStyleMask,
};
use objc2_foundation::{NSObject, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSURL};
use objc2_web_kit::{WKWebView, WKWebViewConfiguration, WKWebsiteDataStore};
use std::cell::{Cell, RefCell};
use std::path::Path;
use std::sync::mpsc::{Sender, channel};
use std::time::{Duration, Instant};
use tauri::AppHandle;

/// US Letter, in points, which is what the Electron versions made.
const PAPER: NSSize = NSSize { width: 612.0, height: 792.0 };
const TIMEOUT: Duration = Duration::from_secs(60);
/// Before the document's own head: only what is in the document itself may load.
const ALLOWED: &str = "<meta http-equiv=\"Content-Security-Policy\" \
    content=\"default-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline' data:\">";

/// The file name to suggest: the one the page asked for, without folders, ending in `.pdf`.
pub fn file_name(asked: &str) -> String {
    let name = asked.rsplit(['/', '\\']).next().unwrap_or_default().trim();
    if name.is_empty() || name == ".pdf" {
        "Note.pdf".into()
    } else if name.to_lowercase().ends_with(".pdf") {
        name.into()
    } else {
        format!("{name}.pdf")
    }
}

struct Printing {
    window: Retained<NSWindow>,
    view: Retained<WKWebView>,
    /// Told when the print is done, and kept until then.
    listener: RefCell<Option<Retained<Listener>>>,
    /// AppKit keeps no hold on the operation while it runs.
    operation: RefCell<Option<Retained<NSPrintOperation>>>,
}

thread_local! {
    /// The print under way, on the main thread. One at a time.
    static NOW: RefCell<Option<Printing>> = const { RefCell::new(None) };
}

struct Done(Cell<Option<Sender<bool>>>);

define_class!(
    // SAFETY: NSObject may be subclassed, and this has no Drop of its own.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Done]
    struct Listener;

    unsafe impl NSObjectProtocol for Listener {}

    impl Listener {
        #[unsafe(method(printOperationDidRun:success:contextInfo:))]
        fn did_run(&self, _operation: &NSPrintOperation, success: bool, _context: *mut std::ffi::c_void) {
            if let Some(done) = self.ivars().0.take() {
                let _ = done.send(success);
            }
        }
    }
);

/// Lays `html` out on paper and returns the PDF, with an outline of its headings when it can have one. Never on the main
/// thread.
pub fn from_html(app: &AppHandle, html: &str) -> Result<Vec<u8>, String> {
    static ONE_AT_A_TIME: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _turn = crate::lock(&ONE_AT_A_TIME);
    let file = std::env::temp_dir().join(format!("puffinote-print-{}.pdf", std::process::id()));
    let _ = std::fs::remove_file(&file);
    let made = print(app, html, &file).and_then(|()| std::fs::read(&file).map_err(|e| e.to_string()));
    let _ = std::fs::remove_file(&file);
    let _ = app.run_on_main_thread(|| drop(NOW.take()));
    let pdf = made?;
    Ok(outline::add(&pdf, &outline::headings(html)).unwrap_or(pdf))
}

/// Does `act` on the main thread and waits for what it returns.
fn on_main<T: Send + 'static>(
    app: &AppHandle,
    act: impl FnOnce(MainThreadMarker) -> T + Send + 'static,
) -> Result<T, String> {
    let (sender, result) = channel();
    app.run_on_main_thread(move || {
        if let Some(main_thread) = MainThreadMarker::new() {
            let _ = sender.send(act(main_thread));
        }
    })
    .map_err(|e| e.to_string())?;
    result.recv().map_err(|e| e.to_string())
}

fn print(app: &AppHandle, html: &str, file: &Path) -> Result<(), String> {
    const FAILED: &str = "Puffinote couldn’t lay the note out for print.";
    // After `<!doctype html>`, if there is one, which must stay first.
    let at = if html.get(..9).is_some_and(|s| s.eq_ignore_ascii_case("<!doctype")) {
        html.find('>').map_or(0, |i| i + 1)
    } else {
        0
    };
    let html = format!("{}{ALLOWED}{}", &html[..at], &html[at..]);
    on_main(app, move |main_thread| load(main_thread, &html))?;
    let end = Instant::now() + TIMEOUT;
    while !on_main(app, |_| is_loaded())? {
        if Instant::now() > end {
            return Err(FAILED.into());
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let (sender, done) = channel();
    let file = file.to_string_lossy().into_owned();
    on_main(app, move |main_thread| run(main_thread, &file, sender))?;
    match done.recv_timeout(TIMEOUT) {
        Ok(true) => Ok(()),
        _ => Err(FAILED.into()),
    }
}

fn load(main_thread: MainThreadMarker, html: &str) {
    let frame = NSRect::new(NSPoint::ZERO, PAPER);
    // SAFETY: all of this is on the main thread, and the window is kept by `NOW`, not by AppKit.
    unsafe {
        let settings = WKWebViewConfiguration::new(main_thread);
        settings.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(main_thread));
        settings.defaultWebpagePreferences().setAllowsContentJavaScript(false);
        let preferences = settings.preferences();
        // Code blocks and highlights are told apart by their background.
        preferences.setShouldPrintBackgrounds(true);
        let view = WKWebView::initWithFrame_configuration(WKWebView::alloc(main_thread), frame, &settings);
        let window = NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(main_thread),
            frame,
            NSWindowStyleMask::Borderless,
            NSBackingStoreType::Buffered,
            true,
        );
        window.setReleasedWhenClosed(false);
        window.setContentView(Some(&view));
        view.loadHTMLString_baseURL(&NSString::from_str(html), None);
        NOW.set(Some(Printing { window, view, listener: RefCell::default(), operation: RefCell::default() }));
    }
}

fn is_loaded() -> bool {
    NOW.with_borrow(|now| {
        // SAFETY: on the main thread.
        now.as_ref().is_some_and(|p| unsafe { !p.view.isLoading() && p.view.estimatedProgress() >= 1.0 })
    })
}

fn run(main_thread: MainThreadMarker, file: &str, done: Sender<bool>) {
    let info = NSPrintInfo::new();
    info.setPaperSize(PAPER);
    // The stylesheet's `@page` has the margins.
    info.setTopMargin(0.0);
    info.setBottomMargin(0.0);
    info.setLeftMargin(0.0);
    info.setRightMargin(0.0);
    info.setHorizontallyCentered(false);
    info.setVerticallyCentered(false);
    let listener: Retained<Listener> = {
        let this = Listener::alloc(main_thread).set_ivars(Done(Cell::new(Some(done))));
        // SAFETY: NSObject's `init` takes nothing and returns the object.
        unsafe { msg_send![super(this), init] }
    };
    NOW.with_borrow(|now| {
        let Some(printing) = now else { return };
        // SAFETY: the constants are AppKit's own, the dictionary takes a URL under that key, the delegate has the method
        // named with the types AppKit calls it with, and `NOW` keeps everything until the print is done.
        unsafe {
            info.setJobDisposition(NSPrintSaveJob);
            let url = NSURL::fileURLWithPath(&NSString::from_str(file));
            let _: () = msg_send![&*info.dictionary(), setObject: &*url, forKey: NSPrintJobSavingURL];
            let operation = printing.view.printOperationWithPrintInfo(&info);
            // Nothing is shown: no dialog, and no progress.
            operation.setShowsPrintPanel(false);
            operation.setShowsProgressPanel(false);
            if let Some(view) = operation.view() {
                view.setFrame(NSRect::new(NSPoint::ZERO, PAPER));
            }
            let delegate: &AnyObject = AsRef::<AnyObject>::as_ref(&*listener);
            operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
                &printing.window,
                Some(delegate),
                Some(sel!(printOperationDidRun:success:contextInfo:)),
                std::ptr::null_mut(),
            );
            printing.operation.replace(Some(operation));
        }
        printing.listener.replace(Some(listener));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_suggested_name_has_no_folders_and_ends_in_pdf() {
        for (asked, want) in [
            ("Trip.pdf", "Trip.pdf"),
            ("Trip", "Trip.pdf"),
            ("Trip.PDF", "Trip.PDF"),
            ("../../etc/x", "x.pdf"),
            ("a\\b.pdf", "b.pdf"),
            ("", "Note.pdf"),
            (" ", "Note.pdf"),
            (".pdf", "Note.pdf"),
        ] {
            assert_eq!(file_name(asked), want, "{asked:?}");
        }
    }
}
