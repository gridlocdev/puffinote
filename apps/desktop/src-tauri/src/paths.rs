//! Paths: comparing them, following links, and where the app keeps its own files.

use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};

/// `path` made absolute against `folder`, with `.` and `..` taken out without looking at the disk.
pub fn resolve(folder: &Path, path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in folder.join(path).components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                // Above the root there is only the root.
                out.pop();
            }
            part => out.push(part),
        }
    }
    out
}

/// An absolute path without `.` and `..`.
pub fn normal(path: &Path) -> PathBuf {
    resolve(Path::new(""), path)
}

/// Is `child` the folder `parent` or inside it? Both are compared as given, without following links. A name that
/// starts with two dots right below `parent` counts as outside.
pub fn is_inside(parent: &Path, child: &Path) -> bool {
    let Ok(rest) = child.strip_prefix(parent) else { return false };
    let first = rest.components().next();
    !first.is_some_and(|part| part.as_os_str().to_string_lossy().starts_with(".."))
}

/// The path with every link followed; None when nothing is there.
pub fn real(path: &Path) -> Option<PathBuf> {
    dunce::canonicalize(path).ok()
}

/// The file a path names after following links. A path that doesn't exist yet is its own target, and a link to
/// nothing is written where it points.
pub fn real_target(path: &Path) -> PathBuf {
    if let Some(real) = real(path) {
        return real;
    }
    match std::fs::read_link(path) {
        Ok(link) => resolve(path.parent().unwrap_or(path), &link),
        Err(_) => path.to_path_buf(),
    }
}

/// `base` with `names` after it, the last pushed first.
pub fn with_tail(mut base: PathBuf, names: &[OsString]) -> PathBuf {
    base.extend(names.iter().rev());
    base
}

/// A path with its nearest existing folder's links followed, so a file that doesn't exist yet still gets one spelling:
/// `/link/new.md` becomes `/real/new.md`.
pub fn real_of_nearest(path: &Path) -> PathBuf {
    let mut probe = path.to_path_buf();
    let mut tail = Vec::new();
    loop {
        if let Some(real) = real(&probe) {
            return with_tail(real, &tail);
        }
        match (probe.parent(), probe.file_name()) {
            (Some(parent), Some(name)) => {
                tail.push(name.to_os_string());
                probe = parent.to_path_buf();
            }
            _ => return path.to_path_buf(),
        }
    }
}

/// The last part of a path, for messages and lists.
pub fn name_of(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

/// A path's extension in lower case, '' for none.
pub fn extension(path: &Path) -> String {
    path.extension().unwrap_or_default().to_string_lossy().to_lowercase()
}

/// How the app was started: the environment and the command line, read once.
#[derive(Clone, Debug, PartialEq)]
pub struct Start {
    /// `PUFFINOTE_HEADLESS=1`, for automated checks: nothing is ever shown on the screen.
    pub headless: bool,
    /// `--user-data-dir=<folder>`: a profile of its own instead of the user's.
    pub profile: Option<PathBuf>,
    /// What else the command line names: folders and files to open.
    pub args: Vec<OsString>,
}

const PROFILE_FLAG: &str = "--user-data-dir=";

impl Start {
    pub fn new(args: impl IntoIterator<Item = OsString>, headless: Option<&str>, cwd: &Path) -> Self {
        let mut start = Self { headless: headless == Some("1"), profile: None, args: Vec::new() };
        for arg in args {
            let text = arg.to_string_lossy();
            if let Some(folder) = text.strip_prefix(PROFILE_FLAG) {
                start.profile = (!folder.is_empty()).then(|| resolve(cwd, Path::new(folder)));
            } else if !text.starts_with('-') {
                start.args.push(arg);
            }
        }
        start
    }

    /// The folder for the app's own files: the one named on the command line, or `Puffinote` in the system's folder
    /// for settings, where every version kept them. A headless run must name one, and never the user's own.
    pub fn data_folder(&self, config: &Path) -> Result<PathBuf, &'static str> {
        let own = config.join("Puffinote");
        let Some(profile) = &self.profile else {
            return if self.headless {
                Err("A headless run needs a profile of its own: --user-data-dir=<folder>.")
            } else {
                Ok(own)
            };
        };
        if self.headless && same_place(profile, &own) {
            return Err("A headless run can’t use your own profile.");
        }
        Ok(profile.clone())
    }
}

fn same_place(a: &Path, b: &Path) -> bool {
    let fold = |p: &Path| real_of_nearest(p).to_string_lossy().to_lowercase();
    fold(a) == fold(b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;

    #[test]
    fn paths_lose_their_dots() {
        for (folder, path, want) in [
            ("/a/b", "c/../d.md", "/a/b/d.md"),
            ("/a/b", "/x/./y", "/x/y"),
            ("/a", "../../../z", "/z"),
            ("", "/a/b/", "/a/b"),
        ] {
            assert_eq!(resolve(Path::new(folder), Path::new(path)), Path::new(want), "{folder} {path}");
        }
    }

    #[test]
    fn inside_means_the_folder_or_anything_below_it() {
        let inside = |a, b| is_inside(Path::new(a), Path::new(b));
        assert!(inside("/a/b", "/a/b") && inside("/a/b", "/a/b/c/d") && inside("/", "/a"));
        assert!(!inside("/a/b", "/a/bc") && !inside("/a/b", "/a") && !inside("/a/b", "/a/b/..c"));
    }

    #[test]
    fn a_headless_run_needs_a_profile_of_its_own() {
        let temp = temp_dir();
        let config = temp.path();
        let start = |args: &[&str], headless| {
            Start::new(args.iter().map(OsString::from), headless, config).data_folder(config)
        };
        let own = config.join("Puffinote");
        assert_eq!(start(&[], None), Ok(own.clone()));
        assert_eq!(start(&["--user-data-dir=p"], None), Ok(config.join("p")));
        assert_eq!(start(&["--user-data-dir=p"], Some("1")), Ok(config.join("p")));
        assert!(start(&[], Some("1")).is_err());
        assert!(start(&["--user-data-dir="], Some("1")).is_err());
        for same in ["Puffinote", "x/../puffinote"] {
            assert!(start(&[&format!("--user-data-dir={same}")], Some("1")).is_err(), "{same}");
        }
        #[cfg(unix)]
        {
            std::fs::create_dir(&own).unwrap();
            std::os::unix::fs::symlink(&own, config.join("link")).unwrap();
            assert!(start(&["--user-data-dir=link"], Some("1")).is_err());
        }
    }

    #[test]
    fn flags_are_not_things_to_open() {
        let args = ["-psn_0_1", "Notes", "--user-data-dir=/p", "a.md"].map(OsString::from);
        let start = Start::new(args, Some("0"), Path::new("/"));
        assert_eq!(start.args, ["Notes", "a.md"].map(OsString::from));
        assert!(!start.headless);
    }
}
