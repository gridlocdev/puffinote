//! What the page may touch. A notebook window: the folders the user picked in a dialog, opened from the system, or opened
//! before. A window for one Markdown file: that file, and its folder to read pictures from.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::lock;
use crate::paths::{is_inside, normal, real, resolve, with_tail};

/// How many folders are remembered.
const LIMIT: usize = 50;
/// How many links to nothing are followed before it counts as a loop.
const MAX_HOPS: usize = 40;

/// The notebook folders the page may touch, the newest first, kept in `granted-folders.json` so a recent notebook still
/// opens the next time.
pub struct FolderGrants {
    file: Option<PathBuf>,
    folders: Mutex<Vec<PathBuf>>,
}

/// A path the page sent, made plain; None unless it is absolute and could name a file.
pub fn absolute(path: &str) -> Option<PathBuf> {
    let given = Path::new(path);
    (given.is_absolute() && !path.contains('\0')).then(|| normal(given))
}

impl FolderGrants {
    pub fn load(file: PathBuf) -> Self {
        let saved = crate::files::read_json(&file);
        let folders = saved.as_ref().and_then(|s| s.as_array()).into_iter().flatten();
        let folders = folders.filter_map(|f| absolute(f.as_str()?)).take(LIMIT).collect();
        Self { file: Some(file), folders: Mutex::new(folders) }
    }

    /// One folder, for this run only.
    fn only(folder: &Path) -> Self {
        Self { file: None, folders: Mutex::new(vec![folder.to_path_buf()]) }
    }

    /// Is `path` a granted folder itself?
    pub fn is_root(&self, path: &Path) -> bool {
        lock(&self.folders).iter().any(|folder| folder == path)
    }

    /// Is `path` inside a granted folder? Checked on the path as given, then again with links followed, so a link inside a
    /// notebook can't reach out of it.
    pub fn allows(&self, path: &Path) -> bool {
        let root = lock(&self.folders).iter().find(|folder| is_inside(folder, path)).cloned();
        let Some(root) = root else { return false };
        let real_root = real(&root).unwrap_or(root);
        // Up to the nearest part that exists, but following a link to nothing on the way: a save through it lands where it
        // points, so that is where to look.
        let mut probe = path.to_path_buf();
        let mut tail = Vec::new();
        let mut hops = 0;
        loop {
            if let Some(real) = real(&probe) {
                return is_inside(&real_root, &with_tail(real, &tail));
            }
            let Some(parent) = probe.parent().map(Path::to_path_buf) else { return false };
            if let Ok(link) = std::fs::read_link(&probe) {
                hops += 1;
                if hops > MAX_HOPS {
                    return false;
                }
                probe = resolve(&parent, &link);
                continue;
            }
            let Some(name) = probe.file_name() else { return false };
            tail.push(name.to_os_string());
            probe = parent;
        }
    }

    pub fn grant(&self, folder: &Path) {
        let mut folders = lock(&self.folders);
        folders.retain(|known| known != folder);
        folders.insert(0, folder.to_path_buf());
        folders.truncate(LIMIT);
        // The grant holds for this run even if it can't be kept.
        if let Some(file) = &self.file
            && let Err(e) = crate::files::write_json(file, &*folders)
        {
            eprintln!("Could not remember the folder: {e}");
        }
    }
}

/// What a window that edits one Markdown file may touch: that file, read and written, and the files in its folder to read
/// (pictures the note shows), also after following links.
pub struct SingleFile {
    pub file: PathBuf,
    pub folder: PathBuf,
    near: FolderGrants,
}

impl SingleFile {
    pub fn new(file: &Path) -> Self {
        let file = normal(file);
        let folder = file.parent().unwrap_or(&file).to_path_buf();
        Self { near: FolderGrants::only(&folder), file, folder }
    }

    pub fn writes(&self, path: &Path) -> bool {
        path == self.file
    }

    pub fn reads(&self, path: &Path) -> bool {
        self.writes(path) || self.near.allows(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;
    use std::fs;

    #[test]
    fn allows_paths_inside_a_granted_folder_and_nothing_outside() {
        let temp = temp_dir();
        let nb = temp.path().join("nb");
        fs::create_dir_all(nb.join("sub")).unwrap();
        let grants = FolderGrants::only(&nb);
        assert!(grants.is_root(&nb) && !grants.is_root(&nb.join("sub")));
        assert!(grants.allows(&nb) && grants.allows(&nb.join("sub/new/deep.md")));
        assert!(!grants.allows(temp.path()) && !grants.allows(&temp.path().join("nbx/a.md")));
        let sent = |p: &str| absolute(p).is_some_and(|p| grants.allows(&p));
        let nb = nb.to_string_lossy();
        assert!(sent(&format!("{nb}/sub/../a.md")));
        for bad in [&format!("{nb}/../x.md"), "relative/a.md", "", &format!("{nb}/a\0.md")] {
            assert!(!sent(bad), "{bad:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn refuses_links_that_lead_out_also_ones_to_nothing() {
        use std::os::unix::fs::symlink;
        let temp = temp_dir();
        let nb = temp.path().join("nb");
        fs::create_dir_all(nb.join(".puffinote")).unwrap();
        fs::write(temp.path().join("secret.md"), "s").unwrap();
        for (to, at) in [
            ("../secret.md", "leak.md"),
            ("..", "up"),
            ("../../out/pwned.txt", ".puffinote/session.json"),
            ("missing.md", "inside-link.md"),
            ("../gone-dir", "gone"),
            ("loop-b", "loop-a"),
            ("loop-a", "loop-b"),
        ] {
            symlink(to, nb.join(at)).unwrap();
        }
        let grants = FolderGrants::only(&nb);
        for bad in ["leak.md", "up/new.md", ".puffinote/session.json", "gone/new.md", "loop-a"] {
            assert!(!grants.allows(&nb.join(bad)), "{bad}");
        }
        assert!(grants.allows(&nb.join("inside-link.md")));
    }

    #[test]
    fn remembers_the_folders_the_newest_first() {
        let temp = temp_dir();
        let file = temp.path().join("profile/granted-folders.json");
        let grants = FolderGrants::load(file.clone());
        let folder = |n: usize| temp.path().join(format!("nb{n}"));
        for n in 0..LIMIT + 5 {
            grants.grant(&folder(n));
        }
        grants.grant(&folder(10));
        let again = FolderGrants::load(file.clone());
        assert_eq!(lock(&again.folders).len(), LIMIT);
        assert_eq!(lock(&again.folders)[0], folder(10));
        assert!(!again.is_root(&folder(0)));
        for damaged in ["{", "{}", r#"["relative", 4]"#] {
            fs::write(&file, damaged).unwrap();
            assert!(lock(&FolderGrants::load(file.clone()).folders).is_empty(), "{damaged}");
        }
    }

    #[test]
    fn reads_the_folders_the_electron_versions_kept() {
        let saved = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../e2e/fixtures/electron-profile/granted-folders.json");
        let grants = FolderGrants::load(saved);
        assert!(cfg!(windows) || grants.is_root(Path::new("/tmp/puffinote-e2e-electron/Notebook")));
    }

    #[test]
    fn a_window_for_one_file_writes_only_it_and_reads_its_folder() {
        let temp = temp_dir();
        let home = temp.path().join("single");
        fs::create_dir_all(home.join("pics")).unwrap();
        fs::write(home.join("Note.md"), "").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(temp.path(), home.join("out")).unwrap();
        let access = SingleFile::new(&home.join("Note.md"));
        assert!(access.writes(&home.join("Note.md")) && !access.writes(&home.join("Other.md")));
        assert!(access.reads(&home.join("pics/a.png")));
        assert!(!access.reads(&home.join("out/x.png")) && !access.reads(&temp.path().join("file.md")));
    }
}
