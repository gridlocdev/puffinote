//! The update check (PRD §3.1): ask GitHub for the newest release, and say when it is newer than this version. Puffinote
//! never downloads or installs anything itself: Download opens the release's page.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::MessageDialogKind;

use crate::dialogs::{self, Question};
use crate::files::{read_json, write_json};
use crate::{Desktop, lock, open_link, window};

const RELEASES_API: &str = "https://api.github.com/repos/gridlocdev/puffinote/releases/latest";
const RELEASES_PAGE: &str = "https://github.com/gridlocdev/puffinote/releases";
/// The automatic check runs at most this often.
const CHECK_INTERVAL_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
const TIMEOUT: Duration = Duration::from_secs(15);

/// A published release: its version without the `v`, and its page.
#[derive(Clone, Debug, PartialEq)]
pub struct Release {
    pub version: String,
    pub url: String,
}

/// What the app remembers about updates, in `updates.json`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Prefs {
    /// Check once a day, on start.
    pub auto: bool,
    /// A version the user chose to skip: the automatic check doesn't mention it again.
    pub skipped: Option<String>,
    /// When the last automatic check ran (ms since 1970).
    pub last_check: f64,
}

impl Default for Prefs {
    fn default() -> Self {
        Self { auto: true, skipped: None, last_check: 0.0 }
    }
}

impl Prefs {
    pub fn load(file: &Path) -> Self {
        let raw = read_json(file).unwrap_or_default();
        Self {
            auto: raw["auto"].as_bool().unwrap_or(true),
            skipped: raw["skipped"].as_str().map(Into::into),
            last_check: raw["lastCheck"].as_f64().unwrap_or(0.0),
        }
    }

    pub fn save(&self, file: &Path) {
        if let Err(e) = write_json(file, self) {
            eprintln!("Could not remember the update settings: {e}");
        }
    }

    pub fn check_due(&self, now_ms: f64) -> bool {
        self.auto && now_ms - self.last_check >= CHECK_INTERVAL_MS
    }
}

/// `v1.2.3` or `1.2.3` → [1, 2, 3]; None for anything else, pre-releases included.
fn parse_version(v: &str) -> Option<[u64; 3]> {
    let v = v.trim();
    let parts: Vec<&str> = v.strip_prefix('v').unwrap_or(v).split('.').collect();
    let number = |s: &str| if s.bytes().all(|b| b.is_ascii_digit()) { s.parse().ok() } else { None };
    match parts[..] {
        [a, b, c] => Some([number(a)?, number(b)?, number(c)?]),
        _ => None,
    }
}

/// Is `latest` a newer version than `current`? False when either can't be read.
pub fn is_newer(latest: &str, current: &str) -> bool {
    matches!((parse_version(latest), parse_version(current)), (Some(a), Some(b)) if a > b)
}

/// The release in GitHub's `releases/latest` answer. Its page must be on this repository's releases.
fn parse_release(json: &Value) -> Option<Release> {
    let tag = json["tag_name"].as_str()?.trim();
    parse_version(tag)?;
    if json["draft"] == true || json["prerelease"] == true {
        return None;
    }
    let page = format!("{RELEASES_PAGE}/");
    let url = json["html_url"].as_str().filter(|u| u.starts_with(&page)).unwrap_or(RELEASES_PAGE);
    Some(Release { version: tag.strip_prefix('v').unwrap_or(tag).into(), url: url.into() })
}

/// Asks GitHub for the newest release.
pub fn fetch_latest_release() -> Result<Release, String> {
    let config = ureq::Agent::config_builder().timeout_global(Some(TIMEOUT)).build();
    let mut answer = ureq::Agent::new_with_config(config)
        .get(RELEASES_API)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "Puffinote")
        .call()
        .map_err(|e| match e {
            ureq::Error::StatusCode(code) => format!("GitHub answered {code}"),
            e => e.to_string(),
        })?;
    let json: Value = answer.body_mut().read_json().map_err(|e| e.to_string())?;
    parse_release(&json).ok_or_else(|| "No release found".into())
}

/// Runs update checks one at a time. Check for Updates… always answers: asked while the automatic check runs, it waits
/// for that one and then checks itself; asked again while one is waiting or running, it shares that one. An automatic
/// check asked for while any check runs is dropped.
#[derive(Default)]
pub struct Checks(Mutex<State>);

#[derive(Default)]
struct State {
    /// The check running now: whether the user asked for it.
    running: Option<bool>,
    /// The user asked while the automatic check ran.
    asked: bool,
}

impl Checks {
    /// Runs `check` on this thread, unless one is running that will answer.
    pub fn request(&self, manual: bool, check: impl Fn(bool)) {
        let mut next = {
            let mut state = lock(&self.0);
            match state.running {
                Some(running) => {
                    state.asked |= manual && !running;
                    return;
                }
                None => state.running = Some(manual),
            }
            manual
        };
        loop {
            check(next);
            let mut state = lock(&self.0);
            if !std::mem::take(&mut state.asked) {
                state.running = None;
                return;
            }
            next = true;
            state.running = Some(true);
        }
    }
}

fn now_ms() -> f64 {
    let since = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    since.map_or(0.0, |d| d.as_secs_f64() * 1000.0)
}

/// Looks for a newer release on another thread. One the user asked for always answers; the daily one stays quiet unless
/// there's a version the user hasn't skipped.
pub fn check(app: &AppHandle, manual: bool) {
    let app = app.clone();
    std::thread::spawn(move || app.state::<Desktop>().updates.request(manual, |manual| run(&app, manual)));
}

/// The daily check, on start, unless the user turned it off.
pub fn check_if_due(app: &AppHandle) {
    if Prefs::load(&app.state::<Desktop>().updates_file()).check_due(now_ms()) {
        check(app, false);
    }
}

/// Check for Updates Automatically in the Help menu, where there is one.
pub fn toggle_automatic(app: &AppHandle) {
    let file = app.state::<Desktop>().updates_file();
    let prefs = Prefs::load(&file);
    Prefs { auto: !prefs.auto, ..prefs }.save(&file);
    for window in window::all(app) {
        window::show_menu(app, Some(&window));
    }
}

fn run(app: &AppHandle, manual: bool) {
    let desktop = app.state::<Desktop>();
    let file = desktop.updates_file();
    let mut prefs = Prefs::load(&file);
    if !manual {
        prefs.last_check = now_ms();
        prefs.save(&file);
    }
    let parent = window::focused(app).or_else(|| window::all(app).into_iter().next());
    let tell = |message: &str, detail: &str, kind| {
        if manual {
            let question = Question { message, detail, kind, buttons: &["OK"], cancel: 0 };
            dialogs::ask(app, parent.as_ref(), question);
        }
    };
    // A check never asks the network: it says what the answer is.
    let found = if desktop.headless { desktop.dialogs.release() } else { fetch_latest_release() };
    let release = match found {
        Ok(release) => release,
        Err(e) => {
            let detail = format!("{e}. Check your connection and try again.");
            return tell("Puffinote couldn’t check for updates.", &detail, MessageDialogKind::Warning);
        }
    };
    let current = app.package_info().version.to_string();
    if !is_newer(&release.version, &current) {
        let detail = format!("Version {current} is the newest.");
        return tell("Puffinote is up to date.", &detail, MessageDialogKind::Info);
    }
    if !manual && prefs.skipped.as_ref() == Some(&release.version) {
        return;
    }
    let detail = format!(
        "You have {current}. Download opens the release page, where you can read what’s new and get the new version."
    );
    let question = Question {
        message: &format!("Puffinote {} is available.", release.version),
        detail: &detail,
        kind: MessageDialogKind::Info,
        buttons: &["Download", "Later", "Skip This Version"],
        cancel: 1,
    };
    let (button, auto) = dialogs::ask_with_checkbox(
        app,
        parent.as_ref(),
        question,
        "Check for updates automatically",
        prefs.auto,
    );
    if button == 2 {
        prefs.skipped = Some(release.version);
    }
    prefs.auto = auto;
    prefs.save(&file);
    if button == 0 {
        open_link(app, &release.url);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Arc;
    use std::sync::mpsc::channel;

    #[test]
    fn versions_compare_by_number() {
        assert!(is_newer("v1.10.0", "1.9.9") && is_newer("2.0.0", "1.1.0"));
        for (latest, current) in [("1.1.0", "1.1.0"), ("1.0.9", "1.1.0")] {
            assert!(!is_newer(latest, current));
        }
        for odd in ["2.0.0-beta", "2.0", "2.0.0.1", "", "v", "+2.0.0"] {
            assert!(!is_newer(odd, "1.0.0"), "{odd}");
        }
    }

    #[test]
    fn a_release_links_only_to_the_apps_own_page() {
        let page = format!("{RELEASES_PAGE}/tag/v2.0.0");
        let read = |v: Value| parse_release(&v);
        assert_eq!(read(json!({ "tag_name": "v2.0.0", "html_url": page })).unwrap().url, page);
        let odd = read(json!({ "tag_name": "v2.0.0", "html_url": "https://example.com/" })).unwrap();
        assert_eq!(odd, Release { version: "2.0.0".into(), url: RELEASES_PAGE.into() });
        for refused in [
            json!({ "tag_name": "v2.0.0", "prerelease": true }),
            json!({ "tag_name": "v2.0.0", "draft": true }),
            json!({ "tag_name": "nightly" }),
            json!("nonsense"),
        ] {
            assert_eq!(read(refused), None);
        }
    }

    #[test]
    fn the_settings_are_remembered_and_a_broken_file_is_survived() {
        let temp = crate::testing::temp_dir();
        let file = temp.path().join("updates.json");
        assert_eq!(Prefs::load(&file), Prefs::default());
        let prefs = Prefs { auto: false, skipped: Some("1.1.0".into()), last_check: 42.0 };
        prefs.save(&file);
        let saved = read_json(&file).unwrap();
        assert_eq!(saved, json!({ "auto": false, "skipped": "1.1.0", "lastCheck": 42.0 }));
        assert_eq!(Prefs::load(&file), prefs);
        std::fs::write(&file, "{ not json").unwrap();
        assert_eq!(Prefs::load(&file), Prefs::default());
    }

    #[test]
    fn an_automatic_check_is_due_once_a_day_unless_turned_off() {
        let at = |last_check, auto| Prefs { auto, last_check, skipped: None };
        let day = CHECK_INTERVAL_MS;
        assert!(at(0.0, true).check_due(day) && !at(1.0, true).check_due(day));
        assert!(!at(0.0, false).check_due(day));
    }

    #[test]
    fn one_check_runs_at_a_time_and_one_the_user_asked_for_is_always_answered() {
        for (first, want) in [(false, vec![false, true]), (true, vec![true])] {
            let checks = Arc::new(Checks::default());
            let (ran, runs) = channel();
            let (release, released) = channel::<()>();
            let running = Arc::clone(&checks);
            let thread = std::thread::spawn(move || {
                running.request(first, |manual| {
                    ran.send(manual).unwrap();
                    if manual == first {
                        released.recv().unwrap();
                    }
                });
            });
            let mut seen = vec![runs.recv().unwrap()];
            for manual in [true, true, false] {
                checks.request(manual, |_| panic!("another check is running"));
            }
            release.send(()).unwrap();
            thread.join().unwrap();
            seen.extend(runs.try_iter());
            assert_eq!(seen, want);
        }
    }
}
