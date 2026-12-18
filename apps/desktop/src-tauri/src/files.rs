//! Reading, saving, listing and moving a notebook's files. Every save is atomic and keeps what another app may have
//! changed meanwhile; the page learns why something was refused from how the message starts.

use serde::Serialize;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use unicode_normalization::UnicodeNormalization;

use crate::lock;
use crate::paths::{is_inside, name_of, real, real_of_nearest, real_target};

/// How the messages start that the page understands (`CONFLICT_*` and `NOT_FOUND` in packages/ui).
const CONFLICT_CHANGED: &str = "PUFFINOTE_CONFLICT_CHANGED";
const CONFLICT_EXISTS: &str = "PUFFINOTE_CONFLICT_EXISTS";
const NOT_FOUND: &str = "PUFFINOTE_NOT_FOUND";
pub const FORBIDDEN: &str = "Forbidden";

pub type Reply<T> = Result<T, String>;

pub fn text<E: std::fmt::Display>(error: E) -> String {
    error.to_string()
}

pub fn exists_already(path: &Path) -> String {
    format!("{CONFLICT_EXISTS}: {}", name_of(path))
}

/// A missing file is the page's `NotFoundError`; anything else is shown as it is.
pub fn file_error(error: &io::Error, path: &Path) -> String {
    if error.kind() == ErrorKind::NotFound {
        format!("{NOT_FOUND}: {}", name_of(path))
    } else {
        format!("{}: {error}", name_of(path))
    }
}

/// A time as JavaScript has it: milliseconds since 1970, with the parts of one the disk keeps.
fn milliseconds(time: io::Result<SystemTime>) -> f64 {
    match time.map(|t| t.duration_since(UNIX_EPOCH)) {
        Ok(Ok(since)) => since.as_secs() as f64 * 1000.0 + f64::from(since.subsec_nanos()) / 1e6,
        Ok(Err(before)) => -(before.duration().as_secs_f64() * 1000.0),
        Err(_) => 0.0,
    }
}

pub fn modified_ms(meta: &Metadata) -> f64 {
    milliseconds(meta.modified())
}

#[cfg(unix)]
fn inode(_path: &Path, meta: &Metadata) -> u64 {
    std::os::unix::fs::MetadataExt::ino(meta)
}

#[cfg(windows)]
fn inode(path: &Path, _meta: &Metadata) -> u64 {
    let info = winapi_util::Handle::from_path_any(path).and_then(|h| winapi_util::file::information(&h));
    info.map_or(0, |i| i.file_index())
}

/// A file's version for conflict checks: its time, size and inode. The time alone can't tell a write from another app on
/// a disk with coarse times (one second, or two on FAT), and an atomic save there brings a new inode even when the size
/// and time match. `path` is where the file is now.
fn version_of(path: &Path, meta: &Metadata) -> String {
    format!("{}:{}:{}", modified_ms(meta), meta.len(), inode(path, meta))
}

/// The version of the file at `path` now; None when there is none.
pub fn version(path: &Path) -> Option<String> {
    fs::metadata(path).ok().map(|meta| version_of(path, &meta))
}

/// Whether two versions are the same state of a file: the size and inode match, the time within a millisecond.
pub fn same_version(a: &str, b: &str) -> bool {
    let parts = |v: &str| {
        let (time, rest) = v.split_once(':')?;
        Some((time.parse::<f64>().ok()?, rest.to_string()))
    };
    match (parts(a), parts(b)) {
        (Some((time_a, rest_a)), Some((time_b, rest_b))) => {
            rest_a == rest_b && (time_a - time_b).abs() <= 1.0
        }
        _ => false,
    }
}

/// One save, move or other change per file at a time, so a save's check and its write can't interleave with another
/// save of that file. The same file under any spelling gets one lock: links are followed (a new file through its nearest
/// existing folder) and case and accents folded, since `Note.md` and `note.md` are one file on most Macs. On a disk where
/// they aren't, two files just wait for each other.
#[derive(Default)]
pub struct FileLocks(Mutex<HashMap<String, Arc<Mutex<()>>>>);

impl FileLocks {
    /// Runs `change` while nothing else changes any of `paths`.
    pub fn run<T>(&self, paths: &[&Path], change: impl FnOnce() -> T) -> T {
        let mut keys: Vec<String> = paths.iter().map(|p| lock_key(p)).collect();
        // Always in one order, so two changes can't wait for each other.
        keys.sort();
        keys.dedup();
        let locks: Vec<_> = {
            let mut all = lock(&self.0);
            all.retain(|_, held| Arc::strong_count(held) > 1);
            keys.into_iter().map(|key| Arc::clone(all.entry(key).or_default())).collect()
        };
        let _held: Vec<_> = locks.iter().map(|l| lock(l)).collect();
        change()
    }
}

fn lock_key(path: &Path) -> String {
    real_of_nearest(path).to_string_lossy().nfc().collect::<String>().to_lowercase()
}

/// How many random bytes name a temporary file (as hex, twice as many digits).
const TEMP_RANDOM_BYTES: usize = 8;

/// The app's own saves on their way: `.<name>.<hex>.tmp`, beside the file they replace. Never listed, and never reported
/// as changes. Early servers used 12 hex digits, so a leftover from one still counts.
pub fn is_temp_file(name: &str) -> bool {
    let Some(rest) = name.strip_prefix('.').and_then(|n| n.strip_suffix(".tmp")) else { return false };
    let Some((before, hex)) = rest.rsplit_once('.') else { return false };
    !before.is_empty()
        && (hex.len() == 12 || hex.len() == 2 * TEMP_RANDOM_BYTES)
        && hex.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn temp_path(file: &Path) -> io::Result<PathBuf> {
    let mut random = [0; TEMP_RANDOM_BYTES];
    getrandom::fill(&mut random).map_err(io::Error::other)?;
    let hex: String = random.iter().map(|b| format!("{b:02x}")).collect();
    Ok(file.with_file_name(format!(".{}.{hex}.tmp", name_of(file))))
}

/// Atomic save of a path, following a link so the link stays and its target is replaced. Returns the version written.
///
/// A temporary file beside it is written, synced and renamed over it, then the folder is synced, so a crash leaves the
/// old file or the new one, whole. The new file keeps the old one's mode, and its owner where that is allowed. A read-only
/// file is refused, since the rename would replace it as long as its folder is writable. A hard-linked file is written
/// in place, since a rename would split it from its other names.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<String> {
    let file = real_target(path);
    let target = fs::metadata(&file).ok();
    if let Some(target) = &target {
        if !target.is_file() {
            return Err(io::Error::other(format!("“{}” is not a file", name_of(&file))));
        }
        if is_read_only(&file, target) {
            return Err(io::Error::other(format!("“{}” is read-only", name_of(&file))));
        }
        if links(&file, target) > 1 {
            let mut open = OpenOptions::new().read(true).write(true).open(&file)?;
            let size = open.metadata()?.len();
            overwrite_in_place(&mut open, bytes, size)?;
            open.sync_all()?;
            return Ok(version_of(&file, &open.metadata()?));
        }
    }
    let temp = temp_path(&file)?;
    let mut open = OpenOptions::new().write(true).create_new(true).open(&temp)?;
    let written = (|| {
        set_mode(&open, target.as_ref())?;
        open.write_all(bytes)?;
        open.sync_all()?;
        keep_owner(&temp, target.as_ref())?;
        // From its own handle, so a write by another app right after the rename can't pass for this one. The rename
        // keeps the inode, the size and the time.
        let version = version_of(&temp, &open.metadata()?);
        drop(open);
        fs::rename(&temp, &file)?;
        Ok(version)
    })();
    if written.is_err() {
        // The save's own error is the one to report; a leftover temporary file is never listed.
        let _ = fs::remove_file(&temp);
        return written;
    }
    sync_folder(file.parent().unwrap_or(&file));
    written
}

/// What `overwrite_in_place` needs of an open file.
trait InPlace: Write + Seek {
    fn cut(&mut self, size: u64) -> io::Result<()>;
}

impl InPlace for File {
    fn cut(&mut self, size: u64) -> io::Result<()> {
        self.set_len(size)
    }
}

/// Writes over a file that a rename would split from its other names. It can't be atomic, but it never empties the file:
/// the part past the old end is written first (and cut off again if the disk is full, leaving the old file as it was),
/// then the old length from the start, which needs no new space, and only then is a longer old tail cut off.
fn overwrite_in_place(file: &mut impl InPlace, bytes: &[u8], old: u64) -> io::Result<()> {
    let split = usize::try_from(old).unwrap_or(usize::MAX).min(bytes.len());
    let (head, tail) = bytes.split_at(split);
    if !tail.is_empty()
        && let Err(e) = file.seek(SeekFrom::Start(old)).and_then(|_| file.write_all(tail))
    {
        let _ = file.cut(old);
        return Err(e);
    }
    file.seek(SeekFrom::Start(0))?;
    file.write_all(head)?;
    if (bytes.len() as u64) < old { file.cut(bytes.len() as u64) } else { Ok(()) }
}

#[cfg(unix)]
fn links(_file: &Path, meta: &Metadata) -> u64 {
    std::os::unix::fs::MetadataExt::nlink(meta)
}

#[cfg(windows)]
fn links(file: &Path, _meta: &Metadata) -> u64 {
    let info = winapi_util::Handle::from_path_any(file).and_then(|h| winapi_util::file::information(&h));
    info.map_or(1, |i| i.number_of_links())
}

/// No write bit at all (the superuser could still write it), or not writable by this process.
#[cfg(unix)]
fn is_read_only(file: &Path, meta: &Metadata) -> bool {
    use std::os::unix::{ffi::OsStrExt, fs::PermissionsExt};
    let Ok(name) = std::ffi::CString::new(file.as_os_str().as_bytes()) else { return true };
    // SAFETY: `name` is a C string that lives through the call.
    meta.permissions().mode() & 0o222 == 0 || unsafe { libc::access(name.as_ptr(), libc::W_OK) } != 0
}

#[cfg(windows)]
fn is_read_only(_file: &Path, meta: &Metadata) -> bool {
    meta.permissions().readonly()
}

/// The replaced file's mode, or the usual one for a new file, past what the process's own mask would take away.
#[cfg(unix)]
fn set_mode(file: &File, replaced: Option<&Metadata>) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mode = replaced.map_or(0o644, |meta| meta.permissions().mode() & 0o7777);
    file.set_permissions(fs::Permissions::from_mode(mode))
}

#[cfg(windows)]
fn set_mode(_file: &File, _replaced: Option<&Metadata>) -> io::Result<()> {
    Ok(())
}

/// Gives the replacement the old file's owner and group, where this process may (only the superuser may give files away).
#[cfg(unix)]
fn keep_owner(file: &Path, replaced: Option<&Metadata>) -> io::Result<()> {
    use std::os::unix::fs::{MetadataExt, chown};
    let Some(old) = replaced else { return Ok(()) };
    match chown(file, Some(old.uid()), Some(old.gid())) {
        Err(e) if !cannot_chown(&e) => Err(e),
        _ => Ok(()),
    }
}

/// The owner can't be given away here: not the superuser, or a disk without owners.
#[cfg(unix)]
fn cannot_chown(error: &io::Error) -> bool {
    let codes = [libc::EPERM, libc::EACCES, libc::EINVAL, libc::ENOTSUP, libc::ENOSYS, libc::EOPNOTSUPP];
    error.raw_os_error().is_some_and(|code| codes.contains(&code))
}

#[cfg(windows)]
fn keep_owner(_file: &Path, _replaced: Option<&Metadata>) -> io::Result<()> {
    Ok(())
}

/// Makes a rename last: without this, a power cut soon after a save can bring the old file back. Windows can't open a
/// folder and some disks can't sync one, so this is done where it can be.
fn sync_folder(folder: &Path) {
    if let Ok(open) = File::open(folder) {
        let _ = open.sync_all();
    }
}

/// What a save expects of the file it replaces.
#[derive(Clone, Copy, Default)]
pub struct Expected<'a> {
    /// The version the page read; the save is refused if the file isn't at it any more, unless `force`.
    pub version: Option<&'a str>,
    pub force: bool,
    /// A new note: refused if the file exists.
    pub create: bool,
}

/// Saves a notebook file, one save per file at a time, and returns the version written. `allows` is asked again once the
/// save has its turn, and again after making its folders: while it waited, a folder on the path may have been swapped for
/// a link out of the notebook.
pub fn save(
    locks: &FileLocks,
    path: &Path,
    bytes: &[u8],
    expected: Expected<'_>,
    allows: impl Fn(&Path) -> bool,
) -> Reply<String> {
    locks.run(&[path], || {
        if !allows(path) {
            return Err(FORBIDDEN.into());
        }
        let now = version(path);
        if expected.create && now.is_some() {
            return Err(exists_already(path));
        }
        if !expected.force
            && let Some(wanted) = expected.version
            && !now.is_some_and(|now| same_version(&now, wanted))
        {
            return Err(format!("{CONFLICT_CHANGED}: the file changed on disk"));
        }
        if let Some(folder) = path.parent() {
            fs::create_dir_all(folder).map_err(text)?;
        }
        if !allows(path) {
            return Err(FORBIDDEN.into());
        }
        write_atomic(path, bytes).map_err(text)
    })
}

/// A file's bytes with the time and version of exactly those bytes.
pub struct FileData {
    pub bytes: Vec<u8>,
    pub modified: f64,
    pub version: String,
}

/// Reads through one handle, so a write by another app can't slip between the version and the bytes and give the page old
/// text under the new version (its next save would then overwrite that write).
pub fn read(path: &Path) -> io::Result<FileData> {
    let mut file = File::open(path)?;
    let meta = file.metadata()?;
    if meta.is_dir() {
        return Err(io::Error::other("is a folder"));
    }
    let mut bytes = Vec::with_capacity(usize::try_from(meta.len()).unwrap_or(0));
    file.read_to_end(&mut bytes)?;
    Ok(FileData { bytes, modified: modified_ms(&meta), version: version_of(path, &meta) })
}

/// One entry of a folder listing.
#[derive(Debug, Serialize)]
pub struct Entry {
    name: String,
    /// Absolute.
    path: PathBuf,
    kind: &'static str,
    size: u64,
    modified: f64,
    /// 0 where the disk doesn't keep it.
    created: f64,
}

impl Entry {
    /// Whether this is the file called `name`.
    pub fn is_file_named(&self, name: &str) -> bool {
        self.kind == "file" && self.name == name
    }
}

/// The files and folders in `dir`, in no set order. The app's own temporary files are left out. A link is followed only
/// while `allows` lets it, so it stays in the notebook, and not when it leads to nothing. A link back to the listed
/// folder, a folder above it, or a folder holding one is left out too: the page loads the tree folder by folder, and
/// following it would never end.
pub fn list(dir: &Path, allows: impl Fn(&Path) -> bool) -> Reply<Vec<Entry>> {
    if !allows(dir) {
        return Err(FORBIDDEN.into());
    }
    let above: Vec<PathBuf> = dir.ancestors().filter_map(real).collect();
    let found = fs::read_dir(dir).map_err(|e| file_error(&e, dir))?;
    let entries = found.flatten().filter_map(|entry| list_one(&entry.path(), &above, &allows)).collect();
    // The plain entries trust that the folder is allowed: ask again now they are read, in case it was swapped for a link
    // out meanwhile.
    if allows(dir) { Ok(entries) } else { Err(FORBIDDEN.into()) }
}

fn list_one(path: &Path, above: &[PathBuf], allows: impl Fn(&Path) -> bool) -> Option<Entry> {
    let name = name_of(path);
    if is_temp_file(&name) {
        return None;
    }
    let mut meta = fs::symlink_metadata(path).ok()?;
    if meta.is_symlink() {
        meta = allows(path).then(|| fs::metadata(path).ok()).flatten()?;
        if meta.is_dir() && real(path).is_none_or(|real| above.iter().any(|a| is_inside(&real, a))) {
            return None;
        }
    }
    let folder = meta.is_dir();
    (folder || meta.is_file()).then(|| Entry {
        name,
        path: path.to_path_buf(),
        kind: if folder { "dir" } else { "file" },
        size: if folder { 0 } else { meta.len() },
        modified: modified_ms(&meta),
        created: milliseconds(meta.created()),
    })
}

/// Renames or moves a file or folder inside a notebook. A taken name is refused, except a change of case on one file.
/// Holds both paths' locks, so a save on its way can't land on the old path after the move, and a new file can't appear
/// at the destination between the check and the rename. A notebook folder itself (`is_root`) never moves.
pub fn move_entry(locks: &FileLocks, from: &Path, to: &Path, is_root: impl Fn(&Path) -> bool) -> Reply<()> {
    if is_root(from) || is_root(to) {
        return Err(FORBIDDEN.into());
    }
    if from == to {
        return Ok(());
    }
    if is_inside(from, to) {
        return Err("A folder can’t move into itself".into());
    }
    locks.run(&[from, to], || {
        if fs::symlink_metadata(from).is_err() {
            return Err(format!("{NOT_FOUND}: {}", name_of(from)));
        }
        if let Some(there) = real(to)
            && Some(there) != real(from)
        {
            return Err(exists_already(to));
        }
        let (old, new) = (from.parent().unwrap_or(from), to.parent().unwrap_or(to));
        fs::create_dir_all(new).map_err(text)?;
        fs::rename(from, to).map_err(text)?;
        sync_folder(new);
        if old != new {
            sync_folder(old);
        }
        Ok(())
    })
}

/// The kinds of document "Open in Default App" hands to the system. Anything else (an app, a script, a shortcut) could
/// run code from a synced or shared notebook, so it is only shown in Finder or the file manager.
const OPENABLE: &str = "pdf txt text md markdown rtf csv tsv json xml html htm log yaml yml toml \
    png jpg jpeg gif webp avif svg bmp tif tiff heic heif ico \
    mp3 m4a aac wav flac ogg opus mp4 m4v mov webm mkv avi \
    doc docx xls xlsx ppt pptx odt ods odp odg pages numbers key epub";

/// May `path` be opened in its default app? Only a regular file whose name, and whose real name after following links, is
/// a document's. Folders are refused: on macOS an app is one.
pub fn is_openable(path: &Path) -> bool {
    let document = |p: &Path| {
        let extension = crate::paths::extension(p);
        OPENABLE.split_whitespace().any(|known| known == extension)
    };
    let Some(real) = real(path) else { return false };
    fs::metadata(&real).is_ok_and(|meta| meta.is_file()) && document(path) && document(&real)
}

/// The Markdown files Puffinote opens on their own, and is offered as an app for (`fileAssociations` in
/// tauri.conf.json).
const MARKDOWN: [&str; 4] = ["md", "markdown", "mdown", "mkd"];

/// What a command line or the system asks to open.
#[derive(Debug, Default, PartialEq)]
pub struct Asked {
    pub folders: Vec<PathBuf>,
    /// Markdown files, each for a window of its own.
    pub files: Vec<PathBuf>,
}

impl Asked {
    /// The folders and Markdown files among `names` that are there, made absolute against `cwd`.
    pub fn new<T: AsRef<OsStr>>(names: impl IntoIterator<Item = T>, cwd: &Path) -> Self {
        let mut asked = Self::default();
        for name in names {
            let path = crate::paths::resolve(cwd, Path::new(name.as_ref()));
            match fs::metadata(&path) {
                Ok(meta) if meta.is_dir() => asked.folders.push(path),
                Ok(meta) if meta.is_file() && MARKDOWN.contains(&crate::paths::extension(&path).as_str()) => {
                    asked.files.push(path);
                }
                _ => {}
            }
        }
        asked
    }

    #[cfg(any(target_os = "macos", debug_assertions, test))]
    pub fn is_empty(&self) -> bool {
        self.folders.is_empty() && self.files.is_empty()
    }
}

/// Is `folder` clearly deleted? Not when its parent is gone too (the drive or share isn't there), nor when the system
/// won't say, as on a Mac that hasn't let this app into the folder yet.
pub fn is_gone(folder: &Path) -> bool {
    folder.parent().is_some_and(Path::is_dir)
        && fs::metadata(folder).is_err_and(|e| e.kind() == io::ErrorKind::NotFound)
}

/// A JSON file of the app's own; None when it isn't there or can't be read.
pub fn read_json(file: &Path) -> Option<serde_json::Value> {
    serde_json::from_slice(&fs::read(file).ok()?).ok()
}

pub fn write_json(file: &Path, value: &impl Serialize) -> io::Result<()> {
    if let Some(folder) = file.parent() {
        fs::create_dir_all(folder)?;
    }
    write_atomic(file, &serde_json::to_vec(value)?).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;
    use std::sync::mpsc::channel;
    use std::time::Duration;

    #[test]
    fn only_a_folder_missing_from_its_parent_is_gone() {
        let temp = temp_dir();
        let notes = temp.path().join("Drive/Notes");
        assert!(!is_gone(&notes), "its drive isn't there");
        fs::create_dir_all(&notes).unwrap();
        assert!(!is_gone(&notes));
        fs::remove_dir(&notes).unwrap();
        assert!(is_gone(&notes));
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_the_app_may_not_look_at_is_not_gone() {
        use std::os::unix::fs::PermissionsExt;
        let temp = temp_dir();
        let drive = temp.path().join("Drive");
        fs::create_dir_all(drive.join("Notes")).unwrap();
        let allow = |mode| fs::set_permissions(&drive, fs::Permissions::from_mode(mode)).unwrap();
        allow(0o000);
        let (refused, gone) = (fs::metadata(drive.join("Notes")).is_err(), is_gone(&drive.join("Notes")));
        allow(0o755);
        // Root may look at everything.
        assert!(!gone, "refused: {refused}");
    }

    const NEW: Expected<'_> = Expected { version: None, force: false, create: true };

    fn over(version: &str) -> Expected<'_> {
        Expected { version: Some(version), ..Expected::default() }
    }

    fn put(path: &Path, bytes: &str, expected: Expected<'_>) -> Reply<String> {
        save(&FileLocks::default(), path, bytes.as_bytes(), expected, |_| true)
    }

    fn names(dir: &Path, allows: impl Fn(&Path) -> bool) -> Vec<String> {
        let mut names: Vec<_> = list(dir, allows).unwrap().into_iter().map(|e| e.name).collect();
        names.sort();
        names
    }

    #[test]
    fn versions_compare_the_time_the_size_and_the_inode() {
        for (a, b, same) in [
            ("1000:5:7", "1000:5:7", true),
            // The same instant, rounded differently.
            ("1000:5:7", "1000.6:5:7", true),
            ("1000:5:7", "1000:6:7", false),
            ("1000:5:7", "1000:5:8", false),
            ("1000:5:7", "1002:5:7", false),
            ("", "", false),
        ] {
            assert_eq!(same_version(a, b), same, "{a} {b}");
        }
    }

    #[test]
    fn a_save_returns_the_version_of_exactly_what_it_wrote() {
        let temp = temp_dir();
        let note = temp.path().join("New folder/note.md");
        let first = put(&note, "first", NEW).unwrap();
        assert!(same_version(&first, &version(&note).unwrap()));
        let second = put(&note, "second", over(&first)).unwrap();
        let data = read(&note).unwrap();
        assert_eq!((data.bytes.as_slice(), data.version), (&b"second"[..], second));
        assert_eq!(data.modified, modified_ms(&fs::metadata(&note).unwrap()));
        assert_eq!(names(note.parent().unwrap(), |_| true), ["note.md"]);
    }

    #[test]
    fn a_save_never_overwrites_what_another_app_wrote() {
        let temp = temp_dir();
        let note = temp.path().join("note.md");
        let ours = put(&note, "ours", NEW).unwrap();
        let time = fs::metadata(&note).unwrap().modified().unwrap();
        // Another app saves within the same second on a disk with coarse times: the time doesn't move.
        let other = temp.path().join("other");
        fs::write(&other, "theirs, longer").unwrap();
        fs::rename(&other, &note).unwrap();
        File::options().write(true).open(&note).unwrap().set_modified(time).unwrap();
        assert!(put(&note, "mine", over(&ours)).unwrap_err().starts_with(CONFLICT_CHANGED));
        assert_eq!(fs::read_to_string(&note).unwrap(), "theirs, longer");
        assert!(put(&note, "mine", NEW).unwrap_err().starts_with(CONFLICT_EXISTS));
        let forced = Expected { version: Some(&ours), force: true, create: false };
        put(&note, "mine", forced).unwrap();
        assert_eq!(fs::read_to_string(&note).unwrap(), "mine");
        fs::remove_file(&note).unwrap();
        assert!(
            put(&note, "mine", over(&ours)).unwrap_err().starts_with(CONFLICT_CHANGED),
            "a file that is gone"
        );
    }

    #[test]
    fn a_file_is_replaced_in_place_only_when_it_has_other_names() {
        let temp = temp_dir();
        let (note, twin) = (temp.path().join("note.md"), temp.path().join("twin.md"));
        fs::write(&note, "a longer old text").unwrap();
        fs::hard_link(&note, &twin).unwrap();
        for new in ["short", "now much longer than the old text was", ""] {
            write_atomic(&note, new.as_bytes()).unwrap();
            assert_eq!(fs::read_to_string(&twin).unwrap(), new);
        }
    }

    /// A disk with room for `room` bytes.
    struct Full {
        bytes: io::Cursor<Vec<u8>>,
        room: usize,
    }

    impl Write for Full {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            let free = self.room.saturating_sub(usize::try_from(self.bytes.position()).unwrap());
            if free == 0 {
                return Err(ErrorKind::StorageFull.into());
            }
            self.bytes.write(&bytes[..bytes.len().min(free)])
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl Seek for Full {
        fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
            self.bytes.seek(to)
        }
    }

    impl InPlace for Full {
        fn cut(&mut self, size: u64) -> io::Result<()> {
            self.bytes.get_mut().truncate(usize::try_from(size).unwrap());
            Ok(())
        }
    }

    #[test]
    fn a_full_disk_leaves_a_hard_linked_file_as_it_was() {
        let mut disk = Full { bytes: io::Cursor::new(b"old text".to_vec()), room: 12 };
        assert!(overwrite_in_place(&mut disk, b"a new text that doesn't fit", 8).is_err());
        assert_eq!(disk.bytes.into_inner(), b"old text");
    }

    #[cfg(unix)]
    #[test]
    fn a_save_keeps_the_mode_follows_links_and_refuses_read_only_files() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let temp = temp_dir();
        let (note, link) = (temp.path().join("note.md"), temp.path().join("link.md"));
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        write_atomic(&note, b"1").unwrap();
        assert_eq!(mode(&note), 0o644);
        fs::set_permissions(&note, fs::Permissions::from_mode(0o666)).unwrap();
        symlink("note.md", &link).unwrap();
        write_atomic(&link, b"2").unwrap();
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!((fs::read_to_string(&note).unwrap().as_str(), mode(&note)), ("2", 0o666));
        fs::set_permissions(&note, fs::Permissions::from_mode(0o444)).unwrap();
        assert!(write_atomic(&note, b"3").unwrap_err().to_string().contains("read-only"));
        assert!(write_atomic(temp.path(), b"3").unwrap_err().to_string().contains("not a file"));
        // A link to nothing is written where it points.
        symlink("made.md", temp.path().join("dangling.md")).unwrap();
        write_atomic(&temp.path().join("dangling.md"), b"4").unwrap();
        assert_eq!(fs::read_to_string(temp.path().join("made.md")).unwrap(), "4");
        assert_eq!(names(temp.path(), |_| true), ["dangling.md", "link.md", "made.md", "note.md"]);
    }

    #[test]
    fn one_files_changes_wait_for_each_other_under_any_spelling() {
        let temp = temp_dir();
        let locks = Arc::new(FileLocks::default());
        let (entered, is_in) = channel();
        let (release, released) = channel::<()>();
        let (holder, held) = (Arc::clone(&locks), temp.path().join("Café.md"));
        let first = std::thread::spawn(move || {
            holder.run(&[&held], || {
                entered.send(()).unwrap();
                released.recv().unwrap();
            });
        });
        is_in.recv().unwrap();
        let (done, is_done) = channel();
        let (other, same) = (Arc::clone(&locks), temp.path().join("CAFE\u{301}.md"));
        let second = std::thread::spawn(move || other.run(&[&same], || done.send(()).unwrap()));
        assert!(is_done.recv_timeout(Duration::from_millis(100)).is_err());
        // Another file doesn't wait.
        locks.run(&[&temp.path().join("b.md")], || ());
        release.send(()).unwrap();
        is_done.recv_timeout(Duration::from_secs(10)).unwrap();
        first.join().unwrap();
        second.join().unwrap();
        locks.run(&[], || ());
        assert!(lock(&locks.0).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn lists_files_and_folders_without_temporary_files_and_links_that_loop_or_leave() {
        use std::os::unix::fs::symlink;
        let temp = temp_dir();
        let (nb, outside) = (temp.path().join("nb"), temp.path().join("outside"));
        let inner = nb.join("Inner");
        fs::create_dir_all(&inner).unwrap();
        fs::create_dir(&outside).unwrap();
        fs::write(inner.join("n.md"), "n").unwrap();
        fs::write(inner.join(".n.md.0123456789abcdef.tmp"), "x").unwrap();
        symlink("..", inner.join("up")).unwrap();
        symlink(".", inner.join("self")).unwrap();
        symlink(&outside, inner.join("out")).unwrap();
        symlink("missing.md", inner.join("dangling.md")).unwrap();
        symlink("Inner", nb.join("down")).unwrap();
        let allows = |p: &Path| real(p).is_some_and(|p| is_inside(&nb, &p));
        assert_eq!(names(&inner, allows), ["n.md"]);
        assert_eq!(names(&nb, allows), ["Inner", "down"]);
        for (a, b) in [("A", "B"), ("B", "A")] {
            fs::create_dir(nb.join(a)).unwrap();
            symlink(format!("../{b}"), nb.join(a).join(format!("to{b}"))).unwrap();
        }
        assert_eq!(names(&nb.join("A"), allows), ["toB"]);
        assert_eq!(names(&nb.join("A/toB"), allows), [""; 0]);
        assert_eq!(list(&outside, allows).unwrap_err(), FORBIDDEN);
        assert!(list(&nb.join("gone"), |_| true).unwrap_err().starts_with(NOT_FOUND));
    }

    #[test]
    fn moves_a_file_but_not_onto_another_into_itself_or_a_notebook() {
        let temp = temp_dir();
        let nb = temp.path();
        let locks = FileLocks::default();
        let go = |from: &str, to: &str| move_entry(&locks, &nb.join(from), &nb.join(to), |p| p == nb);
        fs::write(nb.join("a.md"), "a").unwrap();
        fs::write(nb.join("b.md"), "b").unwrap();
        go("a.md", "Sub/a.md").unwrap();
        assert_eq!(fs::read_to_string(nb.join("Sub/a.md")).unwrap(), "a");
        assert!(go("b.md", "Sub/a.md").unwrap_err().starts_with(CONFLICT_EXISTS));
        assert!(go("Sub", "Sub/In").unwrap_err().contains("into itself"));
        assert!(go("gone.md", "c.md").unwrap_err().starts_with(NOT_FOUND));
        assert_eq!(go("", "Moved").unwrap_err(), FORBIDDEN);
        // A change of case is the same file on a disk that ignores case.
        go("b.md", "B.md").unwrap();
        assert_eq!(names(nb, |_| true), ["B.md", "Sub"]);
    }

    #[test]
    fn a_save_is_checked_again_once_it_has_its_turn() {
        let temp = temp_dir();
        let note = temp.path().join("note.md");
        let asked = std::cell::Cell::new(0);
        // Allowed when it waited, and no longer after its folder was made.
        let allows = |_: &Path| {
            asked.set(asked.get() + 1);
            asked.get() < 2
        };
        let refused = save(&FileLocks::default(), &note, b"secret", NEW, allows);
        assert_eq!(refused.unwrap_err(), FORBIDDEN);
        assert!(!note.exists());
    }

    #[test]
    fn temporary_files_have_a_shape_of_their_own() {
        let made = name_of(&temp_path(Path::new("/nb/My note.md")).unwrap());
        for name in [made.as_str(), ".a.md.0123456789ab.tmp"] {
            assert!(is_temp_file(name), "{name}");
        }
        for name in [
            "a.md",
            ".a.md.tmp",
            ".a.0123.tmp",
            "a.md.0123456789abcdef.tmp",
            ".0123456789abcdef.tmp",
            ".a.0123456789ABCDEF.tmp",
        ] {
            assert!(!is_temp_file(name), "{name}");
        }
    }

    #[test]
    fn opens_documents_but_never_apps_scripts_or_folders() {
        let temp = temp_dir();
        let at = |name: &str| temp.path().join(name);
        for folder in ["Evil.app", "folder.pdf"] {
            fs::create_dir(at(folder)).unwrap();
        }
        for file in ["note.PDF", "run.command", "noext"] {
            fs::write(at(file), "x").unwrap();
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(at("run.command"), at("disguised.pdf")).unwrap();
        assert!(is_openable(&at("note.PDF")));
        for name in ["run.command", "noext", "Evil.app", "folder.pdf", "disguised.pdf", "missing.pdf"] {
            assert!(!is_openable(&at(name)), "{name}");
        }
    }

    #[test]
    fn opens_folders_and_markdown_files_that_are_there() {
        let temp = temp_dir();
        fs::create_dir(temp.path().join("arg.md")).unwrap();
        for file in ["Note.MD", "pic.png"] {
            fs::write(temp.path().join(file), "").unwrap();
        }
        let asked = Asked::new(["arg.md", "./x/../Note.MD", "pic.png", "missing.md"], temp.path());
        assert_eq!(asked.folders, [temp.path().join("arg.md")]);
        assert_eq!(asked.files, [temp.path().join("Note.MD")]);
        assert!(Asked::new(["missing"], temp.path()).is_empty());
    }
}
