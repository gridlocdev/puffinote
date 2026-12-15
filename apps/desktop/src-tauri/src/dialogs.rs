//! Questions and pickers, over the window that asks. A headless run shows none: it notes each one and takes the answer a
//! check left for it, or cancels.

use serde::Serialize;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewWindow, Wry};
use tauri_plugin_dialog::{
    DialogExt, FileDialogBuilder, FilePath, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

use crate::updates::Release;
use crate::{Desktop, lock};

/// Native things a headless run would have shown or done, for the checks to read instead.
#[derive(Default, Serialize)]
pub struct Log {
    /// Links that would have opened in the browser.
    pub links: Vec<String>,
    pub dialogs: Vec<Value>,
    /// Added to the recent documents.
    pub recent: Vec<PathBuf>,
    /// Shown in Finder or the file manager.
    pub revealed: Vec<PathBuf>,
    /// Opened in their default app.
    pub opened: Vec<PathBuf>,
    /// What the mouse did on the title bar.
    pub title_bar: Vec<&'static str>,
}

#[derive(Default)]
pub struct Headless {
    log: Mutex<Log>,
    answers: Mutex<VecDeque<Value>>,
    release: Mutex<Option<Release>>,
}

impl Headless {
    pub fn note(&self, write: impl FnOnce(&mut Log)) {
        write(&mut lock(&self.log));
    }

    #[cfg(debug_assertions)]
    pub fn read(&self) -> Value {
        json!(*lock(&self.log))
    }

    /// The answer to the next dialog: a button's label, or a path for a picker.
    #[cfg(debug_assertions)]
    pub fn answer_next(&self, answer: Value) {
        lock(&self.answers).push_back(answer);
    }

    /// The newest release there is, as far as a headless run knows.
    #[cfg(debug_assertions)]
    pub fn set_release(&self, release: Release) {
        *lock(&self.release) = Some(release);
    }

    pub fn release(&self) -> Result<Release, String> {
        lock(&self.release).clone().ok_or_else(|| "A headless run has no network".into())
    }

    fn ask(&self, dialog: Value) -> Option<String> {
        self.note(|log| log.dialogs.push(dialog));
        lock(&self.answers).pop_front()?.as_str().map(Into::into)
    }
}

#[derive(Clone, Copy)]
pub struct Question<'a> {
    pub message: &'a str,
    pub detail: &'a str,
    pub kind: MessageDialogKind,
    /// One to three. Return presses the first.
    pub buttons: &'a [&'a str],
    /// The button that closing the dialog stands for.
    pub cancel: usize,
}

/// Asks, and waits for the answer: the index of the button pressed. Never on the main thread.
pub fn ask(app: &AppHandle, parent: Option<&WebviewWindow>, question: Question<'_>) -> usize {
    let Question { message, detail, kind, buttons, cancel } = question;
    let index = |label: &str| buttons.iter().position(|b| *b == label).unwrap_or(cancel);
    let desktop = app.state::<Desktop>();
    if desktop.headless {
        let shown = json!({ "message": message, "detail": detail, "buttons": buttons });
        return desktop.dialogs.ask(shown).map_or(cancel, |label| index(&label));
    }
    let text = |i: usize| buttons[i].to_string();
    let labels = match buttons.len() {
        0 | 1 => MessageDialogButtons::OkCustom(buttons.first().map_or("OK", |b| *b).into()),
        2 => MessageDialogButtons::OkCancelCustom(text(0), text(1)),
        _ => MessageDialogButtons::YesNoCancelCustom(text(0), text(1), text(2)),
    };
    let mut dialog = app.dialog().message(detail).title(message).kind(kind).buttons(labels);
    if let Some(parent) = parent {
        dialog = dialog.parent(parent);
    }
    match dialog.blocking_show_with_result() {
        MessageDialogResult::Custom(label) => index(&label),
        MessageDialogResult::Ok | MessageDialogResult::Yes => 0,
        MessageDialogResult::No => 1.min(buttons.len() - 1),
        MessageDialogResult::Cancel => cancel,
    }
}

/// `ask` with a tick under the text: also returns whether it is on. Off macOS the system's dialogs can't hold one, and the
/// Help menu has it instead.
pub fn ask_with_checkbox(
    app: &AppHandle,
    parent: Option<&WebviewWindow>,
    question: Question<'_>,
    label: &str,
    on: bool,
) -> (usize, bool) {
    let desktop = app.state::<Desktop>();
    #[cfg(target_os = "macos")]
    if !desktop.headless {
        return crate::mac::ask_with_checkbox(app, parent, question, label, on);
    }
    if desktop.headless {
        desktop.dialogs.note(|log| log.dialogs.push(json!({ "checkbox": label, "on": on })));
    }
    let button = ask(app, parent, question);
    // A check turns the tick off by leaving one more answer.
    let untick =
        desktop.headless && lock(&desktop.dialogs.answers).pop_front_if(|a| *a == json!(false)).is_some();
    (button, on && !untick)
}

/// Asks for a folder to open as a notebook.
pub fn pick_folder(window: &WebviewWindow) -> Option<PathBuf> {
    let build =
        |dialog: FileDialogBuilder<Wry>| dialog.set_can_create_directories(true).blocking_pick_folder();
    pick(window, json!({ "pick": "folder" }), build)
}

/// Asks where to save a file, suggesting a name.
pub fn pick_place(window: &WebviewWindow, name: &str) -> Option<PathBuf> {
    let extension = crate::paths::extension(std::path::Path::new(name));
    let build = |mut dialog: FileDialogBuilder<Wry>| {
        if !extension.is_empty() {
            dialog = dialog.add_filter(extension.to_uppercase(), &[&extension]);
        }
        dialog.set_file_name(name).set_can_create_directories(true).blocking_save_file()
    };
    pick(window, json!({ "save": name }), build)
}

fn pick(
    window: &WebviewWindow,
    shown: Value,
    show: impl FnOnce(FileDialogBuilder<Wry>) -> Option<FilePath>,
) -> Option<PathBuf> {
    let desktop = window.state::<Desktop>();
    if desktop.headless {
        return desktop.dialogs.ask(shown).map(PathBuf::from);
    }
    show(window.dialog().file().set_parent(window))?.into_path().ok()
}
