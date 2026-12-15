//! Export as HTML and Download Notebook: the page hands the web view a download, which lands in a temporary file, and the
//! system's Save dialog asks where it should go.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};
use std::{fs, io};
use tauri::webview::DownloadEvent;
use tauri::{Manager, WebviewWindow};
use tauri_plugin_dialog::MessageDialogKind;

use crate::{dialogs, lock};

/// A download under way: where it lands, and the name to offer.
struct Landing {
    temp: PathBuf,
    name: String,
}

/// A window's downloads under way, by address. Every one has its own, which the page makes for it.
#[derive(Default)]
pub struct Downloads(Mutex<HashMap<String, Landing>>);

impl Downloads {
    /// Follows one download; true lets it go on.
    pub fn handle(&self, webview: &tauri::Webview, event: DownloadEvent<'_>) -> bool {
        match event {
            DownloadEvent::Requested { url, destination } => {
                static COUNT: AtomicU32 = AtomicU32::new(0);
                let n = COUNT.fetch_add(1, Ordering::Relaxed);
                let name = destination.file_name().unwrap_or_default().to_string_lossy().into_owned();
                let temp =
                    std::env::temp_dir().join(format!("puffinote-download-{}-{n}", std::process::id()));
                destination.clone_from(&temp);
                lock(&self.0).insert(url.into(), Landing { temp, name });
            }
            DownloadEvent::Finished { url, success, .. } => {
                let window = webview.app_handle().get_webview_window(webview.label());
                if let (Some(download), Some(window)) = (lock(&self.0).remove(url.as_str()), window) {
                    // The dialog waits for an answer, which it can't on this thread.
                    std::thread::spawn(move || finish(&window, &download, success));
                }
            }
            _ => {}
        }
        true
    }
}

fn finish(window: &WebviewWindow, download: &Landing, success: bool) {
    let kept = if success {
        dialogs::pick_place(window, &download.name).map_or(Ok(()), |to| move_file(&download.temp, &to))
    } else {
        Err(io::Error::other("The file could not be made."))
    };
    // Gone already when it was moved.
    let _ = fs::remove_file(&download.temp);
    if let Err(e) = kept {
        let question = dialogs::Question {
            message: &format!("“{}” wasn’t saved.", download.name),
            detail: &e.to_string(),
            kind: MessageDialogKind::Error,
            buttons: &["OK"],
            cancel: 0,
        };
        dialogs::ask(window.app_handle(), Some(window), question);
    }
}

/// Moves a file, also to another drive.
fn move_file(from: &Path, to: &Path) -> io::Result<()> {
    fs::rename(from, to).or_else(|_| fs::copy(from, to).map(|_| ()))
}
