//! Pictures and videos in notes, at `pnfile://local/<encoded path>`. Only files a window may read are served, in ranges, so
//! a video plays and seeks without being read whole first.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use tauri::http::{Request, Response, StatusCode, header};

use crate::grants::absolute;
use crate::paths::extension;

pub const SCHEME: &str = "pnfile";

/// How a file's address starts. Windows reaches an app's own schemes through http.
pub fn base() -> &'static str {
    if cfg!(windows) { "http://pnfile.localhost/" } else { "pnfile://local/" }
}

/// The most one answer to a range holds; the player asks for the rest.
const MOST: u64 = 4 * 1024 * 1024;

fn content_type(file: &Path) -> &'static str {
    match extension(file).as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "tif" | "tiff" => "image/tiff",
        "heic" => "image/heic",
        "heif" => "image/heif",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "ogv" => "video/ogg",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        _ => "application/octet-stream",
    }
}

/// What a `Range` header asks for.
#[derive(Debug, PartialEq)]
enum Wanted {
    Everything,
    /// The first and last byte.
    Part(u64, u64),
    /// It can't be met.
    Bad,
}

fn parse_range(header: Option<&str>, size: u64) -> Wanted {
    let Some(header) = header else { return Wanted::Everything };
    let Some((from, to)) = header.trim().strip_prefix("bytes=").and_then(|r| r.split_once('-')) else {
        return Wanted::Bad;
    };
    let number =
        |text: &str| text.bytes().all(|b| b.is_ascii_digit()).then(|| text.parse::<u64>().ok()).flatten();
    let last = size.saturating_sub(1);
    let (start, end) = match (from, to) {
        ("", count) => match number(count) {
            Some(count) if count > 0 => (size.saturating_sub(count), last),
            _ => return Wanted::Bad,
        },
        (start, "") => (number(start).unwrap_or(u64::MAX), last),
        (start, end) => match number(end) {
            Some(end) => (number(start).unwrap_or(u64::MAX), end.min(last)),
            None => return Wanted::Bad,
        },
    };
    if start >= size || end < start { Wanted::Bad } else { Wanted::Part(start, end) }
}

fn refusal(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

/// `/Users/me/Notes/pic.png` → the path; on Windows `/C:/Notes/pic.png` → `C:\Notes\pic.png`.
fn file_of(url_path: &str) -> Option<PathBuf> {
    let path = percent_encoding::percent_decode_str(url_path).decode_utf8().ok()?;
    absolute(if cfg!(windows) { path.trim_start_matches('/') } else { &path })
}

/// Answers a request for a file, whole or the range asked for.
pub fn serve(request: &Request<Vec<u8>>, may_read: impl Fn(&Path) -> bool) -> Response<Vec<u8>> {
    let Some(file) = file_of(request.uri().path()).filter(|file| may_read(file)) else {
        return refusal(StatusCode::FORBIDDEN);
    };
    let range = request.headers().get(header::RANGE).and_then(|r| r.to_str().ok());
    answer(&file, range).unwrap_or_else(|_| refusal(StatusCode::NOT_FOUND))
}

fn read_range(file: &Path, start: u64, length: u64) -> io::Result<Vec<u8>> {
    let mut open = File::open(file)?;
    open.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    open.take(length).read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn answer(file: &Path, range: Option<&str>) -> Result<Response<Vec<u8>>, Box<dyn std::error::Error>> {
    let size = std::fs::metadata(file)?.len();
    let builder = Response::builder()
        .header(header::CONTENT_TYPE, content_type(file))
        .header(header::ACCEPT_RANGES, "bytes");
    let (builder, body) = match parse_range(range, size) {
        Wanted::Bad => {
            let builder = builder.status(StatusCode::RANGE_NOT_SATISFIABLE);
            (builder.header(header::CONTENT_RANGE, format!("bytes */{size}")), Vec::new())
        }
        Wanted::Everything => (builder, read_range(file, 0, size)?),
        Wanted::Part(start, end) => {
            let body = read_range(file, start, (end - start + 1).min(MOST))?;
            let last = start + (body.len() as u64).saturating_sub(1);
            let builder = builder.status(StatusCode::PARTIAL_CONTENT);
            (builder.header(header::CONTENT_RANGE, format!("bytes {start}-{last}/{size}")), body)
        }
    };
    Ok(builder.header(header::CONTENT_LENGTH, body.len()).body(body)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;
    use percent_encoding::{AsciiSet, NON_ALPHANUMERIC};

    /// What JavaScript's `encodeURIComponent` encodes.
    const URI_COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'!')
        .remove(b'~')
        .remove(b'*')
        .remove(b'\'')
        .remove(b'(')
        .remove(b')');

    #[test]
    fn reads_the_ranges_a_video_asks_for() {
        assert_eq!(parse_range(None, 100), Wanted::Everything);
        for (range, start, end) in [
            ("bytes=0-", 0, 99),
            ("bytes=10-19", 10, 19),
            ("bytes=90-500", 90, 99),
            ("bytes=-30", 70, 99),
            ("bytes=-300", 0, 99),
        ] {
            assert_eq!(parse_range(Some(range), 100), Wanted::Part(start, end), "{range}");
        }
        for range in
            ["bytes=100-", "bytes=5-2", "items=0-1", "bytes=-", "bytes=-0", "bytes=a-b", "bytes=+1-2"]
        {
            assert_eq!(parse_range(Some(range), 100), Wanted::Bad, "{range}");
        }
        assert_eq!(parse_range(Some("bytes=0-"), 0), Wanted::Bad);
    }

    #[test]
    fn serves_the_files_a_window_may_read_and_nothing_else() {
        let temp = temp_dir();
        let notebook = temp.path().join("Note book #1");
        std::fs::create_dir(&notebook).unwrap();
        std::fs::write(notebook.join("a b.mp4"), "0123456789").unwrap();
        std::fs::write(temp.path().join("secret.mp4"), "no").unwrap();
        // The address as the bridge's `fileUrl` writes it: `base()`, then each part of the path encoded, with `/` between.
        let url_of = |file: &Path| {
            let path = file.to_string_lossy().replace('\\', "/");
            let parts = path.trim_start_matches('/').split('/');
            let encode = |part| percent_encoding::utf8_percent_encode(part, URI_COMPONENT).to_string();
            format!("{}{}", base(), parts.map(encode).collect::<Vec<_>>().join("/"))
        };
        let get = |file: &Path, range: Option<&str>| {
            let mut request = Request::builder().uri(url_of(file));
            if let Some(range) = range {
                request = request.header("Range", range);
            }
            serve(&request.body(Vec::new()).unwrap(), |p| p.starts_with(&notebook))
        };
        let clip = notebook.join("a b.mp4");
        let whole = get(&clip, None);
        assert_eq!((whole.status(), whole.body().as_slice()), (StatusCode::OK, &b"0123456789"[..]));
        assert_eq!(whole.headers()["content-type"], "video/mp4");
        let part = get(&clip, Some("bytes=2-4"));
        assert_eq!((part.status(), part.body().as_slice()), (StatusCode::PARTIAL_CONTENT, &b"234"[..]));
        assert_eq!(part.headers()["content-range"], "bytes 2-4/10");
        assert_eq!(get(&clip, Some("bytes=20-")).status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(get(&temp.path().join("secret.mp4"), None).status(), StatusCode::FORBIDDEN);
        assert_eq!(get(&notebook.join("../secret.mp4"), None).status(), StatusCode::FORBIDDEN);
        assert_eq!(get(&notebook.join("gone.mp4"), None).status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn a_long_video_comes_in_parts() {
        let temp = temp_dir();
        let file = temp.path().join("long.mov");
        std::fs::write(&file, vec![7; usize::try_from(MOST).unwrap() + 10]).unwrap();
        let part = answer(&file, Some("bytes=5-")).unwrap();
        assert_eq!(part.body().len() as u64, MOST);
        assert_eq!(part.headers()["content-range"], format!("bytes 5-{}/{}", MOST + 4, MOST + 10));
    }
}
