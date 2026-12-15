//! Watching a notebook folder for changes by other apps. A burst of events becomes one call with the absolute paths that
//! changed; a steady stream (a sync tool, a build writing into the folder) still reports every so often.

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant};

use crate::files::is_temp_file;
use crate::paths::{name_of, real};

#[derive(Clone, Copy)]
pub struct Timing {
    /// Quiet time before a batch is reported.
    pub quiet: Duration,
    /// How long a steady stream may put a report off.
    pub most: Duration,
    /// How long to wait before a watcher that failed is started again.
    pub retry: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            quiet: Duration::from_millis(200),
            most: Duration::from_secs(2),
            retry: Duration::from_secs(2),
        }
    }
}

enum Message {
    Event(notify::Result<Event>),
    Stop,
}

/// Watches until it is dropped.
pub struct FolderWatch(Sender<Message>);

impl Drop for FolderWatch {
    fn drop(&mut self) {
        let _ = self.0.send(Message::Stop);
    }
}

/// Calls `on_change` with what changed in `root`; with `deep`, in the folders inside it too. If the watcher fails (too
/// many open files, the folder renamed), it is started again and the whole folder is reported as changed, since changes
/// were missed. The paths start with `root` as it was given, also when that is a link.
pub fn watch_folder(
    root: &Path,
    deep: bool,
    timing: Timing,
    on_change: impl Fn(Vec<PathBuf>) + Send + 'static,
) -> FolderWatch {
    let (sender, messages) = channel();
    let (root, events) = (root.to_path_buf(), sender.clone());
    let (started, is_started) = channel();
    std::thread::spawn(move || {
        let mode = if deep { RecursiveMode::Recursive } else { RecursiveMode::NonRecursive };
        let start = || {
            let events = events.clone();
            let mut watcher = notify::recommended_watcher(move |event| {
                let _ = events.send(Message::Event(event));
            })?;
            watcher.watch(&root, mode)?;
            Ok::<_, notify::Error>(watcher)
        };
        let first = start();
        let _ = started.send(());
        gather(&root, &messages, timing, first.ok(), || start().ok(), &on_change);
    });
    // Changes made from here on are noticed.
    let _ = is_started.recv();
    FolderWatch(sender)
}

fn gather(
    root: &Path,
    messages: &Receiver<Message>,
    timing: Timing,
    mut watcher: Option<RecommendedWatcher>,
    start: impl Fn() -> Option<RecommendedWatcher>,
    on_change: &impl Fn(Vec<PathBuf>),
) {
    let real_root = real(root).unwrap_or_else(|| root.to_path_buf());
    let mut pending = BTreeSet::new();
    // When the oldest pending change came, and the newest.
    let mut since: Option<(Instant, Instant)> = None;
    let mut retry_at = watcher.is_none().then(|| Instant::now() + timing.retry);
    loop {
        let report_at = since.map(|(first, last)| (last + timing.quiet).min(first + timing.most));
        let wake = [report_at, retry_at].into_iter().flatten().min();
        let next = match wake {
            Some(at) => messages.recv_timeout(at.saturating_duration_since(Instant::now())),
            None => messages.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        let mut came = false;
        match next {
            Ok(Message::Event(Ok(event))) => {
                let paths = changed(root, &real_root, &event);
                came = !paths.is_empty();
                pending.extend(paths);
            }
            Ok(Message::Event(Err(e))) => {
                eprintln!("Watching the folder failed: {e}");
                watcher = None;
                retry_at = Some(Instant::now() + timing.retry);
            }
            Err(RecvTimeoutError::Timeout) => {}
            Ok(Message::Stop) | Err(RecvTimeoutError::Disconnected) => return,
        }
        let now = Instant::now();
        if watcher.is_none() && retry_at.is_some_and(|at| now >= at) {
            watcher = start();
            retry_at = watcher.is_none().then(|| now + timing.retry);
            if watcher.is_some() {
                pending.insert(root.to_path_buf());
                came = true;
            }
        }
        if report_at.is_some_and(|at| now >= at) {
            since = None;
            on_change(std::mem::take(&mut pending).into_iter().collect());
        } else if came {
            since = Some((since.map_or(now, |(first, _)| first), now));
        }
    }
}

/// The paths an event is about, or the whole folder when the system lost count.
fn changed(root: &Path, real_root: &Path, event: &Event) -> Vec<PathBuf> {
    if event.need_rescan() {
        return vec![root.to_path_buf()];
    }
    // Linux also reports files being read.
    if matches!(event.kind, EventKind::Access(_)) {
        return Vec::new();
    }
    let given = |path: &PathBuf| {
        let inside = path.strip_prefix(real_root).or_else(|_| path.strip_prefix(root)).ok()?;
        if is_temp_file(&name_of(path)) {
            return None;
        }
        Some(if inside.as_os_str().is_empty() { root.to_path_buf() } else { root.join(inside) })
    };
    event.paths.iter().filter_map(given).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;
    use std::fs;

    const LONG: Duration = Duration::from_secs(10);

    fn quick() -> Timing {
        Timing { quiet: Duration::from_millis(50), retry: Duration::from_millis(50), ..Timing::default() }
    }

    fn watched(root: &Path, deep: bool, timing: Timing) -> (FolderWatch, Receiver<Vec<PathBuf>>) {
        let (sender, batches) = channel();
        let watch = watch_folder(root, deep, timing, move |paths| {
            let _ = sender.send(paths);
        });
        (watch, batches)
    }

    /// Everything reported until `path` is.
    fn until(batches: &Receiver<Vec<PathBuf>>, path: &Path) -> Vec<PathBuf> {
        let mut seen: Vec<PathBuf> = Vec::new();
        while !seen.iter().any(|p| p == path) {
            seen.extend(batches.recv_timeout(LONG).expect("the change is noticed"));
        }
        seen
    }

    #[test]
    fn reports_changes_in_subfolders_without_the_apps_own_temporary_files() {
        let temp = temp_dir();
        let sub = temp.path().join("sub");
        fs::create_dir(&sub).unwrap();
        let (watch, batches) = watched(temp.path(), true, quick());
        fs::write(sub.join(".a.md.0123456789abcdef.tmp"), "x").unwrap();
        fs::write(sub.join("a.md"), "x").unwrap();
        let seen = until(&batches, &sub.join("a.md"));
        assert!(seen.iter().all(|p| p.extension().is_none_or(|e| e != "tmp")), "{seen:?}");
        // Dropped, it tells of nothing more.
        drop(watch);
        fs::write(sub.join("late.md"), "x").unwrap();
        while let Ok(late) = batches.recv_timeout(Duration::from_millis(400)) {
            assert!(!late.contains(&sub.join("late.md")), "{late:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn paths_start_with_the_folder_as_it_was_given() {
        let temp = temp_dir();
        let (folder, link) = (temp.path().join("real"), temp.path().join("link"));
        fs::create_dir(&folder).unwrap();
        std::os::unix::fs::symlink(&folder, &link).unwrap();
        let (_watch, batches) = watched(&link, true, quick());
        fs::write(folder.join("a.md"), "x").unwrap();
        until(&batches, &link.join("a.md"));
    }

    #[test]
    fn still_reports_during_a_steady_stream_of_changes() {
        let temp = temp_dir();
        let timing =
            Timing { quiet: Duration::from_secs(5), most: Duration::from_millis(300), ..Timing::default() };
        let (_watch, batches) = watched(temp.path(), true, timing);
        let log = temp.path().join("log.txt");
        let end = Instant::now() + LONG;
        let mut reports = 0;
        while reports < 2 && Instant::now() < end {
            fs::write(&log, format!("{:?}", Instant::now())).unwrap();
            // Always inside the quiet time.
            reports += usize::from(batches.recv_timeout(Duration::from_millis(20)).is_ok());
        }
        assert_eq!(reports, 2);
    }

    #[test]
    fn a_folder_that_comes_back_is_watched_again_and_reported_whole() {
        let temp = temp_dir();
        let root = temp.path().join("later");
        let (_watch, batches) = watched(&root, true, quick());
        fs::create_dir(&root).unwrap();
        until(&batches, &root);
    }
}
