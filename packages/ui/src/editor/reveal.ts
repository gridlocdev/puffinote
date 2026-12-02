import { embedTarget, embedWidth, type Token } from '@puffinote/markdown';
import { selectionIntersects, type Selection, type TextDocument } from '@puffinote/text';
import { isImagePath, isVideoPath } from '../platform/paths.ts';

/**
 * How the editor draws Markdown:
 * - `live`: live preview; markers conceal until the caret or selection reaches them (PRD §10.2).
 * - `source`: every marker shows, still styled.
 * - `raw`: the literal source in one monospace style.
 */
export type ViewMode = 'live' | 'source' | 'raw';

/** What is revealed on one line, from the selection (PRD §10.2). */
export interface LineReveal {
  /** The caret or selection touches this line. */
  readonly lineActive: boolean;
  /** The line-prefix markers (`#`, `>`, a bullet, a checkbox) show as written. Never in Rich view. */
  readonly prefixActive: boolean;
  /** Inline nodes whose Markdown shows: only a picture under View Link Text. */
  readonly nodes: ReadonlySet<number>;
  /** The block this line belongs to shows its raw source. Never in Rich view. */
  readonly blockRevealed: boolean;
}

const none: ReadonlySet<number> = new Set();

/**
 * The reveal state of a line spanning `[lineStart, lineEnd]`, from its line-relative tokens
 * (`MarkdownModel.lineTokensRelative`). Rich view is full rich text (PRD §10.2): the caret never reveals a
 * marker, a heading's `#`, a link's address or a table's pipes. The one thing that shows its Markdown is the
 * picture at `shownPicture` (View Link Text, PRD §10.6), while the selection still touches it.
 */
export function lineReveal(
  tokens: readonly Token[],
  lineStart: number,
  lineEnd: number,
  selection: Selection,
  shownPicture: number | null = null,
): LineReveal {
  const lineActive = selectionIntersects(selection, lineStart, lineEnd - lineStart);
  // Shared objects, so a memoized line sees an unchanged prop.
  if (!lineActive) return concealedReveal;
  if (shownPicture === null || shownPicture < lineStart || shownPicture > lineEnd) return activeReveal;
  for (const t of tokens) {
    if (!isPictureToken(t)) continue;
    let start = Infinity;
    let end = -Infinity;
    for (const u of tokens) {
      if (u.node !== t.node) continue;
      start = Math.min(start, lineStart + u.start);
      end = Math.max(end, lineStart + u.start + u.length);
    }
    if (shownPicture < start || shownPicture >= end) continue;
    if (!selectionIntersects(selection, start, end - start)) continue;
    return { lineActive, prefixActive: false, nodes: new Set([t.node]), blockRevealed: false };
  }
  return activeReveal;
}

/**
 * `prev` when it reveals the same as `next`, else `next`. The surface keeps each line's last reveal through
 * this, so a selection that moves without changing what a line shows leaves the memoized line alone.
 */
export function keepReveal(prev: LineReveal | undefined, next: LineReveal): LineReveal {
  if (!prev || prev === next) return next;
  if (
    prev.lineActive !== next.lineActive ||
    prev.prefixActive !== next.prefixActive ||
    prev.blockRevealed !== next.blockRevealed ||
    prev.nodes.size !== next.nodes.size
  ) {
    return next;
  }
  for (const n of next.nodes) if (!prev.nodes.has(n)) return next;
  return prev;
}

/** A line nothing reveals (the caret is elsewhere). */
export const concealedReveal: LineReveal = {
  lineActive: false,
  prefixActive: false,
  nodes: none,
  blockRevealed: false,
};
const activeReveal: LineReveal = { lineActive: true, prefixActive: false, nodes: none, blockRevealed: false };

/** A picture drawn in the note: its Markdown's range in the document, and its link as written. */
export interface PictureAt {
  readonly start: number;
  readonly end: number;
  /** The link as written, or `[[name]]` for a wiki embed (`pictureRef`). */
  readonly url: string;
}

export { embedTarget, embedWidth };

/** Whether `t` is the token a picture is drawn from: an image's link, or a wiki embed of a picture file. */
export function isPictureToken(t: Token): boolean {
  if (t.node === 0) return false;
  if (t.type === 'imageUrl') return true;
  if (t.type !== 'embed') return false;
  const target = embedTarget(t.meta);
  return isImagePath(target) || isVideoPath(target);
}

/**
 * The reference a picture token stands for: its link as written, or `[[name]]` for a wiki embed, which has no
 * folder and is looked up by name (PRD §10.6).
 */
export function pictureRef(t: Token, doc: TextDocument): string {
  if (t.type === 'embed') return `[[${embedTarget(t.meta)}]]`;
  return t.meta ?? doc.getText(t.start, t.length);
}

/** The name in a `[[name]]` picture reference, or null for an ordinary link. */
export function embedRefName(ref: string): string | null {
  return ref.startsWith('[[') && ref.endsWith(']]') ? ref.slice(2, -2) : null;
}

/** The source range of the picture on this line that covers `offset`, or `null` when none does. */
export function pictureExtent(
  tokens: readonly Token[],
  offset: number,
): { start: number; end: number } | null {
  const url = tokens.find((t) => isPictureToken(t) && inNode(tokens, t.node, offset));
  return url ? nodeExtent(tokens, url.node) : null;
}

/** The picture on this line whose `![alt](url)` covers `offset`: its whole range and its link, or `null`. */
export function pictureCovering(
  tokens: readonly Token[],
  offset: number,
  doc: TextDocument,
): PictureAt | null {
  const url = tokens.find((t) => isPictureToken(t) && inNode(tokens, t.node, offset));
  return url ? { ...nodeExtent(tokens, url.node), url: pictureRef(url, doc) } : null;
}

/**
 * The picture whose link starts at `urlStart` on this line: the whole `![alt](url)` and its link, or `null`
 * when no picture's link starts there.
 */
export function pictureWithUrlAt(
  tokens: readonly Token[],
  urlStart: number,
  doc: TextDocument,
): PictureAt | null {
  const url = tokens.find((t) => isPictureToken(t) && t.start === urlStart);
  if (!url) return null;
  return { ...nodeExtent(tokens, url.node), url: pictureRef(url, doc) };
}

function nodeExtent(tokens: readonly Token[], node: number): { start: number; end: number } {
  let start = Infinity;
  let end = -Infinity;
  for (const t of tokens) {
    if (t.node !== node) continue;
    start = Math.min(start, t.start);
    end = Math.max(end, t.start + t.length);
  }
  return { start, end };
}

function inNode(tokens: readonly Token[], node: number, offset: number): boolean {
  return tokens.some((t) => t.node === node && offset >= t.start && offset < t.start + t.length);
}
