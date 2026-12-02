import type { Token } from '@puffinote/markdown';
import { isCollapsed, selectionEnd, selectionStart } from '@puffinote/text';
import type { EditorState } from './editorState.ts';

/** A link written in a line, line-relative: its whole Markdown, and the text and address it shows. */
export interface LinkAt {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  /** The address; `[[name]]` for a wiki link. */
  readonly url: string;
  /** A wiki link (`[[name]]`) opens but has no address to edit. */
  readonly wiki: boolean;
}

/** The link on a line whose Markdown covers column `col` (`start <= col < end`), or null. */
export function linkAt(tokens: readonly Token[], lineText: string, col: number): LinkAt | null {
  for (const u of tokens) {
    if (u.type !== 'linkUrl' && u.type !== 'autolink' && u.type !== 'wikiLink') continue;
    let start = u.start;
    let end = u.start + u.length;
    if (u.node !== 0) {
      for (const t of tokens) {
        if (t.node !== u.node) continue;
        start = Math.min(start, t.start);
        end = Math.max(end, t.start + t.length);
      }
    }
    if (col < start || col >= end) continue;
    const url = u.meta ?? lineText.slice(u.start, u.start + u.length);
    if (u.type === 'wikiLink') return { start, end, text: url, url: `[[${url}]]`, wiki: true };
    if (u.type === 'autolink') return { start, end, text: url, url, wiki: false };
    // `[text](url)`: the text runs from after `[` to the `](` that ends right before the address.
    const mid = tokens.find(
      (t) => t.node === u.node && t.type === 'marker' && t.start + t.length === u.start,
    );
    const textEnd = mid ? mid.start : start + 1;
    return { start, end, text: lineText.slice(start + 1, textEnd), url, wiki: false };
  }
  return null;
}

/**
 * The Markdown for a link showing `text` that goes to `url`: `[text](url)`, the bare text when the address is
 * empty, and the bare address when the text is empty or the same. An address with spaces or brackets goes in
 * `<…>`, and brackets in the text are escaped, so the link reads back as written.
 */
export function linkMarkdown(text: string, url: string): string {
  const address = url.trim();
  const shown = text.replace(/\s+/g, ' ').trim();
  if (address === '') return shown;
  if (shown === '' || shown === address) return /^https?:\/\/\S+$/i.test(address) ? address : `<${address}>`;
  const dest = /[\s()<>]/.test(address) ? `<${address.replace(/[<>]/g, encodeURIComponent)}>` : address;
  return `[${shown.replace(/([[\]\\])/g, '\\$1')}](${dest})`;
}

/** What the link dialog shows and gives back. */
export interface LinkFields {
  readonly text: string;
  readonly url: string;
}

/** Ask for a link's text and address; resolves null on Cancel. */
export type AskLink = (current: LinkFields) => Promise<LinkFields | null>;

/** The link whose Markdown covers `offset`, or ends right at it, in document offsets; null if none. */
export function linkCovering(state: EditorState, offset: number): LinkAt | null {
  const doc = state.document;
  const p = doc.getPosition(offset);
  const start = doc.getLineStart(p.line);
  const text = doc.getLineText(p.line);
  const tokens = state.model.lineTokensRelative(p.line);
  const l = linkAt(tokens, text, p.column) ?? (p.column > 0 ? linkAt(tokens, text, p.column - 1) : null);
  return l && { ...l, start: start + l.start, end: start + l.end };
}

/**
 * Replace `range` with `text` and put the caret after it, unless the note changed since `version` (the user
 * typed while a dialog was open).
 */
export function replaceLink(
  state: EditorState,
  range: { readonly start: number; readonly end: number },
  text: string,
  version = state.version.peek(),
): void {
  if (state.version.peek() !== version) return;
  const caret = range.start + text.length;
  state.apply({ start: range.start, length: range.end - range.start, text, anchor: caret, caret });
}

/**
 * Edit `link` (document offsets), or with null the link at a collapsed caret or a new one over the selection:
 * ask for its text and address, then write it (Insert Link and Edit Link… in Rich view, PRD §10.3). A selected
 * address fills the address field. Resolves true when it wrote the link.
 */
export async function askAndWriteLink(
  state: EditorState,
  ask: AskLink,
  link: LinkAt | null,
): Promise<boolean> {
  const sel = state.selection.peek();
  const found = link ?? (isCollapsed(sel) ? linkCovering(state, sel.caret) : null);
  if (found?.wiki) return false;
  const version = state.version.peek();
  const range = found ?? { start: selectionStart(sel), end: selectionEnd(sel) };
  const selected = state.document.getText(range.start, range.end - range.start);
  const isUrl = /^(https?:\/\/|mailto:)\S+$/.test(selected);
  const current = found ?? { text: isUrl ? '' : selected, url: isUrl ? selected : '' };
  const answer = await ask({ text: current.text, url: current.url });
  if (!answer) return false;
  replaceLink(state, range, linkMarkdown(answer.text, answer.url), version);
  return true;
}
