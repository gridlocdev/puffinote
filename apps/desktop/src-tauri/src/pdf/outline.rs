//! The outline (bookmarks) of an exported PDF (PRD §10.5): one entry for each of the note's headings, nested by level,
//! each going to where the heading is printed. WebKit's print leaves none, so PDFKit adds it afterwards: each heading is
//! found in the pages' text, in order.

use objc2::msg_send;
use objc2::rc::{Allocated, Retained, autoreleasepool};
use objc2::runtime::{AnyClass, AnyObject};
use objc2_foundation::{NSData, NSInteger, NSPoint, NSRect, NSString, NSUInteger};

#[link(name = "PDFKit", kind = "framework")]
unsafe extern "C" {}

#[derive(Debug, PartialEq, Eq)]
pub struct Heading {
    /// 1 to 6.
    pub level: u8,
    /// Plain text: no tags, entities decoded, white space collapsed.
    pub text: String,
}

/// The headings of an exported note's HTML (`<h1>` to `<h6>`), in order. One with no text, such as a picture, is left
/// out. The export escapes the note's text, so a `<h1>` written in the note or a code block isn't one.
pub fn headings(html: &str) -> Vec<Heading> {
    // ASCII lower-casing keeps every byte where it was.
    let lower = html.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(found) = lower[at..].find("<h") {
        let start = at + found + 2;
        at = start;
        let bytes = lower.as_bytes();
        let level = match bytes.get(start) {
            Some(digit @ b'1'..=b'6') => digit - b'0',
            _ => continue,
        };
        if !matches!(bytes.get(start + 1), Some(b'>' | b' ' | b'\t' | b'\n' | b'\r')) {
            continue;
        }
        let Some(open_end) = lower[start..].find('>').map(|i| start + i + 1) else { break };
        let Some(close) = lower[open_end..].find(&format!("</h{level}")).map(|i| open_end + i) else { break };
        let text = plain(&html[open_end..close]);
        if !text.is_empty() {
            out.push(Heading { level, text });
        }
        at = close;
    }
    out
}

/// `markup` without its tags, its entities decoded and its white space collapsed.
fn plain(markup: &str) -> String {
    let mut text = String::new();
    let mut in_tag = false;
    for c in markup.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => text.push(c),
            _ => {}
        }
    }
    decode(&text).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`, `&nbsp;` and numeric references; anything else stays as written.
fn decode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        rest = &rest[amp..];
        let decoded = rest.get(1..).and_then(|r| r.find(';')).and_then(|semi| {
            let name = &rest[1..=semi];
            let c = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some('\u{a0}'),
                _ => name
                    .strip_prefix("#x")
                    .or_else(|| name.strip_prefix("#X"))
                    .map(|hex| u32::from_str_radix(hex, 16))
                    .or_else(|| name.strip_prefix('#').map(str::parse))
                    .and_then(Result::ok)
                    .and_then(char::from_u32),
            };
            c.map(|c| (c, semi + 2))
        });
        match decoded {
            Some((c, len)) => {
                out.push(c);
                rest = &rest[len..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Where each heading starts in `pages` (each page's text), as (page, UTF-16 offset), or None when one isn't there.
/// Each is looked for after the one before. A heading is a block of its own, so a match on lines of its own comes
/// first, which skips the same words earlier in a paragraph; any match will do when there is none.
pub fn place(headings: &[Heading], pages: &[String]) -> Option<Vec<(usize, usize)>> {
    let pages: Vec<Vec<(char, usize)>> = pages
        .iter()
        .map(|page| {
            let mut offset = 0;
            page.chars()
                .map(|c| {
                    let at = offset;
                    offset += c.len_utf16();
                    (c, at)
                })
                .collect()
        })
        .collect();
    let mut from = (0, 0);
    let mut out = Vec::with_capacity(headings.len());
    for heading in headings {
        let wanted: Vec<char> = heading.text.chars().collect();
        let (page, start, end) =
            find(&pages, from, &wanted, true).or_else(|| find(&pages, from, &wanted, false))?;
        out.push((page, pages[page][start].1));
        from = (page, end);
    }
    Some(out)
}

/// The first match of `wanted` at or after `from`, as (page, start, end) in chars. A space in `wanted` matches any run of
/// white space, line breaks included.
fn find(
    pages: &[Vec<(char, usize)>],
    from: (usize, usize),
    wanted: &[char],
    own_lines: bool,
) -> Option<(usize, usize, usize)> {
    for (page, text) in pages.iter().enumerate().skip(from.0) {
        let first = if page == from.0 { from.1 } else { 0 };
        for start in first..text.len() {
            let Some(end) = match_at(text, start, wanted) else { continue };
            if !own_lines || (line_edge(text[..start].iter().rev()) && line_edge(text[end..].iter())) {
                return Some((page, start, end));
            }
        }
    }
    None
}

/// Where a match of `wanted` at `start` ends.
fn match_at(text: &[(char, usize)], start: usize, wanted: &[char]) -> Option<usize> {
    let mut at = start;
    for &c in wanted {
        if c == ' ' {
            if !text.get(at)?.0.is_whitespace() {
                return None;
            }
            while text.get(at).is_some_and(|t| t.0.is_whitespace()) {
                at += 1;
            }
        } else if text.get(at)?.0 == c {
            at += 1;
        } else {
            return None;
        }
    }
    Some(at)
}

/// Whether only spaces lie between here and a line break or the edge of the page.
fn line_edge<'a>(mut chars: impl Iterator<Item = &'a (char, usize)>) -> bool {
    chars
        .find(|t| !matches!(t.0, ' ' | '\t'))
        .is_none_or(|t| matches!(t.0, '\n' | '\r' | '\u{2028}' | '\u{2029}'))
}

/// `pdf` with an outline of `headings`, or None when it can't have one (no headings, one not found, PDFKit failing).
pub fn add(pdf: &[u8], headings: &[Heading]) -> Option<Vec<u8>> {
    if headings.is_empty() {
        return None;
    }
    autoreleasepool(|_| {
        // SAFETY: PDFKit's classes and methods, with the argument and return types PDFKit declares; every object is
        // made here and used on this thread only.
        unsafe {
            let class = |name: &std::ffi::CStr| AnyClass::get(name);
            let (document_class, outline_class, destination_class) =
                (class(c"PDFDocument")?, class(c"PDFOutline")?, class(c"PDFDestination")?);
            let data = NSData::with_bytes(pdf);
            let document: Allocated<AnyObject> = msg_send![document_class, alloc];
            let document: Option<Retained<AnyObject>> = msg_send![document, initWithData: &*data];
            let document = document?;
            // PDFKit writes out a new file only for a document whose pages changed, not for one given an outline, so the
            // pages are copied into a new document.
            let new = |class: &AnyClass| -> Option<Retained<AnyObject>> { msg_send![class, new] };
            let out = new(document_class)?;
            let count: NSUInteger = msg_send![&*document, pageCount];
            let mut pages = Vec::with_capacity(count);
            let mut texts = Vec::with_capacity(count);
            for i in 0..count {
                let page: Option<Retained<AnyObject>> = msg_send![&*document, pageAtIndex: i];
                let page: Option<Retained<AnyObject>> = msg_send![&*page?, copy];
                let page = page?;
                let text: Option<Retained<NSString>> = msg_send![&*page, string];
                texts.push(text.map(|t| t.to_string()).unwrap_or_default());
                let _: () = msg_send![&*out, insertPage: &*page, atIndex: i];
                pages.push(page);
            }
            let attributes: Option<Retained<AnyObject>> = msg_send![&*document, documentAttributes];
            let _: () = msg_send![&*out, setDocumentAttributes: attributes.as_deref()];
            let places = place(headings, &texts)?;
            let root = new(outline_class)?;
            // The entries that can still take children, deepest last, with their levels.
            let mut open: Vec<(u8, Retained<AnyObject>)> = vec![(0, root.clone())];
            for (heading, (page, offset)) in headings.iter().zip(places) {
                let page = &pages[page];
                let bounds: NSRect = msg_send![&**page, characterBoundsAtIndex: offset as NSInteger];
                let top = NSPoint::new(bounds.origin.x, bounds.origin.y + bounds.size.height);
                let destination: Allocated<AnyObject> = msg_send![destination_class, alloc];
                let destination: Option<Retained<AnyObject>> =
                    msg_send![destination, initWithPage: &**page, atPoint: top];
                let entry = new(outline_class)?;
                let _: () = msg_send![&*entry, setLabel: &*NSString::from_str(&heading.text)];
                let _: () = msg_send![&*entry, setDestination: destination.as_deref()];
                while open.last().is_some_and(|(level, _)| *level >= heading.level) {
                    open.pop();
                }
                let parent = &open.last()?.1;
                let children: NSUInteger = msg_send![&**parent, numberOfChildren];
                let _: () = msg_send![&**parent, insertChild: &*entry, atIndex: children];
                open.push((heading.level, entry));
            }
            let _: () = msg_send![&*out, setOutlineRoot: &*root];
            let data: Option<Retained<NSData>> = msg_send![&*out, dataRepresentation];
            data.map(|data| data.to_vec())
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(level: u8, text: &str) -> Heading {
        Heading { level, text: text.into() }
    }

    #[test]
    fn headings_come_from_the_export_in_order_as_plain_text() {
        let html = "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<title>Trip &amp; more</title>\n\
            <style>\nh1, h2 { line-height: 1.25; }\n</style>\n</head>\n<body>\n\
            <h1>Trip <em>plan</em></h1>\n<p>Some <strong>text</strong></p>\n<hr>\n\
            <h2>Fish &amp; <code>chips</code> &lt;3</h2>\n<blockquote>\n<h3>Quoted   heading</h3>\n</blockquote>\n\
            <h6><a href=\"https://example.com/?a=1&amp;b=2\">Link</a> &quot;x&quot; &#233;&#xE9;&nbsp;y</h6>\n\
            <h2><img src=\"data:image/png;base64,AA\" alt=\"pic\"></h2>\n\
            <pre><code>&lt;h1&gt;not a heading&lt;/h1&gt;\n</code></pre>\n<H4>Upper</H4>\n</body>\n</html>\n";
        assert_eq!(
            headings(html),
            [
                h(1, "Trip plan"),
                h(2, "Fish & chips <3"),
                h(3, "Quoted heading"),
                h(6, "Link \"x\" éé y"),
                h(4, "Upper"),
            ]
        );
    }

    #[test]
    fn unknown_or_broken_entities_stay_as_written() {
        assert_eq!(plain("a &bogus; b & c &#xZZ; &#1114112; &amp"), "a &bogus; b & c &#xZZ; &#1114112; &amp");
    }

    #[test]
    fn an_unclosed_heading_ends_the_list() {
        assert_eq!(headings("<h1>One</h1><h2>Two"), [h(1, "One")]);
    }

    #[test]
    fn each_heading_is_found_on_lines_of_its_own_after_the_one_before() {
        let pages = [
            "Trip plan\nRemember the Packing list before you go.\nMore text.".to_string(),
            "Packing list\nShoes ☕ and socks\nShoes ☕\nA heading that\nwraps\n".to_string(),
        ];
        let found = place(
            &[h(1, "Trip plan"), h(2, "Packing list"), h(3, "Shoes ☕"), h(2, "A heading that wraps")],
            &pages,
        );
        // UTF-16 offsets: "☕" is one unit, and the second "Shoes ☕" starts after "Packing list\nShoes ☕ and socks\n".
        assert_eq!(found, Some(vec![(0, 0), (1, 0), (1, 31), (1, 39)]));
    }

    #[test]
    fn a_heading_inside_a_line_is_found_when_there_is_nothing_better() {
        let pages = ["1. Intro text\n".to_string()];
        assert_eq!(place(&[h(1, "Intro")], &pages), Some(vec![(0, 3)]));
    }

    #[test]
    fn a_heading_that_isnt_there_means_no_outline() {
        let pages = ["One\nTwo\n".to_string()];
        assert_eq!(place(&[h(1, "Two"), h(1, "One")], &pages), None);
        assert_eq!(place(&[h(1, "Three")], &pages), None);
    }
}
