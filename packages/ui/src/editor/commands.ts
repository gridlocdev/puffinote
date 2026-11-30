import {
  computeEnter,
  nestedUnder,
  parseLinePrefix,
  type LinePrefix,
  renumberOrderedList,
  stripDuplicateTaskMarker,
  taskMark,
  taskStateOrder,
  toggledTaskState,
  type TaskState,
} from '@puffinote/markdown';
import {
  isCollapsed,
  selectionEnd,
  selectionLength,
  selectionStart,
  type Selection,
  type TextDocument,
} from '@puffinote/text';
import type { ViewMode } from './reveal.ts';

/**
 * One undoable change: replace `[start, start + length)` with `text`, then select `[anchor, caret]` in the
 * changed document. Every editing command is a pure function from the document and selection to an `Edit`, so
 * the editor applies it in one step and tests can run it without a DOM.
 */
export interface Edit {
  readonly start: number;
  readonly length: number;
  readonly text: string;
  readonly anchor: number;
  readonly caret: number;
}

/** Where the caret is, which changes what Enter and Tab mean. */
export type EditContext = 'text' | 'code' | 'table';

export const defaultIndent = '    ';

/** Apply `edit` to `doc` (for tests and for chaining). */
export function applyEditTo(doc: TextDocument, edit: Edit): TextDocument {
  return doc.replace(edit.start, edit.length, edit.text);
}

/** The document's line ending: CRLF when its first line break is one, else LF. */
export function lineEnding(doc: TextDocument): string {
  return doc.lineCount > 1 && doc.getLineText(0).endsWith('\r') ? '\r\n' : '\n';
}

/** `text` with its line breaks (LF, CRLF or CR) written as `doc`'s, so a CRLF note stays CRLF. */
export function withLineEnding(doc: TextDocument, text: string): string {
  return lineEnding(doc) === '\n' ? text.replace(/\r\n?/g, '\n') : text.replace(/\r\n?|\n/g, '\r\n');
}

/**
 * Where `[from, to)` of `before` lies in `after`, taking what changed between them as one replaced stretch (the
 * edits made while pasted pictures saved). A range that ran into the changed stretch collapses to its start.
 */
export function mapRange(
  before: TextDocument,
  after: TextDocument,
  from: number,
  to: number,
): { from: number; to: number } {
  if (before === after) return { from, to };
  const a = before.getText();
  const b = after.getText();
  const max = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < max && a.charCodeAt(prefix) === b.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  while (
    suffix < max - prefix &&
    a.charCodeAt(a.length - 1 - suffix) === b.charCodeAt(b.length - 1 - suffix)
  ) {
    suffix++;
  }
  const changedEnd = a.length - suffix;
  const map = (x: number): number | null =>
    x <= prefix ? x : x >= changedEnd ? x + b.length - a.length : null;
  const f = map(from);
  const t = map(to);
  if (f === null || t === null) {
    const at = f ?? prefix;
    return { from: at, to: at };
  }
  return { from: f, to: t };
}

/** Where `offset` is after `edit`: past the edit it shifts, inside it it moves to the end of the new text. */
export function offsetAfterEdit(edit: Edit, offset: number): number {
  if (offset <= edit.start) return offset;
  if (offset >= edit.start + edit.length) return offset + edit.text.length - edit.length;
  return edit.start + edit.text.length;
}

/**
 * Replace `[from, to)` with a line for each picture link, each on a line of its own, so the rich view shows it
 * (PRD §10.6). The caret goes after the last one.
 */
export function pictureLinesEdit(
  doc: TextDocument,
  from: number,
  to: number,
  links: readonly string[],
): Edit {
  // Never split a CRLF: a spot between its `\r` and `\n` is taken as the end of the line's text.
  from = beforeLineBreak(doc, from);
  to = Math.max(from, beforeLineBreak(doc, to));
  const start = doc.getLineStart(doc.getPosition(from).line);
  const endLine = doc.getPosition(to).line;
  const end = doc.getLineStart(endLine) + doc.getLineText(endLine).length;
  const before = doc.getText(start, from - start).trim() ? '\n' : '';
  const after = doc.getText(to, end - to).trim() ? '\n' : '';
  const text = withLineEnding(doc, before + links.join('\n') + after);
  const caret = from + text.length;
  return { start: from, length: to - from, text, anchor: caret, caret };
}

/**
 * The text a paste inserts at `at`: plain text with the note's line ending, without a task marker that would
 * double the one already at the caret (PRD §10.1).
 */
export function pasteText(doc: TextDocument, at: number, pasted: string): string {
  const p = doc.getPosition(at);
  const lf = pasted.replace(/\r\n?/g, '\n');
  return withLineEnding(doc, stripDuplicateTaskMarker(lf, doc.getLineText(p.line), p.column));
}

/** `offset`, or the `\r` before it when it sits between the two halves of a CRLF. */
function beforeLineBreak(doc: TextDocument, offset: number): number {
  return offset > 0 && offset < doc.length && doc.getText(offset - 1, 2) === '\r\n' ? offset - 1 : offset;
}

function replaceSelection(sel: Selection, text: string, caretInText = text.length): Edit {
  const start = selectionStart(sel);
  const caret = start + caretInText;
  return { start, length: selectionLength(sel), text, anchor: caret, caret };
}

function lineOf(doc: TextDocument, offset: number): number {
  return doc.getPosition(offset).line;
}

function contentOf(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

// ----- Enter -----

/**
 * Enter (PRD §10.1): continue a list or quote, exit an empty item, keep a code block's indent, and otherwise
 * start a new paragraph, which is a blank line (`\n\n`) in the formatted views and one `\n` in raw view.
 */
export function enterEdit(
  doc: TextDocument,
  sel: Selection,
  mode: ViewMode,
  context: EditContext,
  indent = defaultIndent,
): Edit {
  const start = selectionStart(sel);
  const line = lineOf(doc, start);
  const lineStart = doc.getLineStart(line);
  const lineText = contentOf(doc.getLineText(line));
  const col = start - lineStart;

  const eol = lineEnding(doc);
  if (mode === 'raw') return replaceSelection(sel, eol);
  if (context === 'code') {
    const indent = /^[ \t]*/.exec(lineText)![0].slice(0, col);
    return replaceSelection(sel, eol + indent);
  }
  if (context === 'table') return replaceSelection(sel, eol);

  const r = computeEnter(lineText, col);
  if (r.kind === 'exit' && isCollapsed(sel)) {
    // An empty nested item goes up one level, as Shift+Tab would, keeping its marker; a top-level one leaves
    // the list.
    const p = parseLinePrefix(lineText);
    if (p.hasList && (p.indent > 0 || nestedInQuote(lineText, p))) {
      const up = outdentEdit(doc, sel, indent);
      if (up) return up;
    }
    const at = lineStart + r.exitStart;
    return { start: at, length: r.exitLength, text: '', anchor: at, caret: at };
  }
  if (r.kind === 'continue') return withRenumber(doc, replaceSelection(sel, withLineEnding(doc, r.text)));
  if (r.kind === 'above' && isCollapsed(sel)) {
    // One new line above, with the caret at the start of the text of the item it pushed down: an empty item
    // like it (a task as `[ ]`), numbered as itself so the renumber counts the pushed item on from it. The
    // first item of a list gets one too, so the list grows upward instead of leaving a blank line behind.
    const p = parseLinePrefix(lineText);
    const text = withLineEnding(doc, p.hasList ? itemPrefix(p, p.number) + '\n' : r.text);
    const caret = lineStart + text.length + p.length;
    return withRenumber(doc, { start: lineStart, length: 0, text, anchor: caret, caret });
  }
  return replaceSelection(sel, eol);
}

// ----- Backspace and Delete -----

/**
 * Backspace at the start of a list item's text (PRD §10.1): take off the whole marker (bullet or number and
 * any task box) in one step, keeping the indent and quote, so the item becomes a plain line. Numbered items
 * after it start a new list at 1. Null anywhere else, so Backspace deletes one character.
 */
export function backspaceItemEdit(doc: TextDocument, sel: Selection): Edit | null {
  if (!isCollapsed(sel)) return null;
  const line = lineOf(doc, sel.caret);
  const lineStart = doc.getLineStart(line);
  const p = parseLinePrefix(doc.getLineText(line));
  if (!p.hasList || sel.caret - lineStart !== p.length) return null;
  const at = lineStart + p.markerStart;
  const edit = { start: at, length: p.length - p.markerStart, text: '', anchor: at, caret: at };
  return withRenumber(doc, edit, [line + 1], 'all');
}

/**
 * Delete `[start, end)`. When that joins lines (a selection across items, Backspace at a line start, Delete at
 * a line end), numbered lists around the caret renumber in the same step (PRD §10.1). Null when the range
 * stays inside one line, so the caller deletes as typing does.
 */
export function joinLinesDeleteEdit(doc: TextDocument, start: number, end: number): Edit | null {
  if (end <= start || lineOf(doc, start) === lineOf(doc, end)) return null;
  return withRenumber(doc, { start, length: end - start, text: '', anchor: start, caret: start });
}

/** Delete `[start, end)` as one edit (Backspace on a selection, Cut), renumbering lists when it joins lines. */
export function deleteRangeEdit(doc: TextDocument, start: number, end: number): Edit {
  return (
    joinLinesDeleteEdit(doc, start, end) ?? {
      start,
      length: end - start,
      text: '',
      anchor: start,
      caret: start,
    }
  );
}

/** An empty item like `p`'s (same indent, quote and bullet, an open box for a task), numbered `n`. */
function itemPrefix(p: LinePrefix, n: number): string {
  let prefix = p.indentText + p.quote;
  if (p.list === 'unordered') prefix += `${p.bullet} `;
  else if (p.list === 'ordered') prefix += `${n}${p.delim} `;
  if (p.hasTask) prefix += '[ ] ';
  return prefix;
}

/**
 * Take the picture written at `[start, end)` out of the note (Delete Picture, PRD §10.6). A picture alone on
 * its line takes the line with it; the caret lands where the picture was.
 */
export function removeRangeEdit(doc: TextDocument, start: number, end: number): Edit {
  const line = lineOf(doc, start);
  const lineStart = doc.getLineStart(line);
  const text = contentOf(doc.getLineText(line));
  const rest = text.slice(0, start - lineStart) + text.slice(end - lineStart);
  if (rest.trim().length > 0 || doc.lineCount === 1) {
    return { start, length: end - start, text: '', anchor: start, caret: start };
  }
  // The whole line goes: with the line break after it, or before it on the last line.
  const lineEnd = lineStart + text.length;
  const last = line === doc.lineCount - 1;
  const from = last ? lineStart - (doc.getText(lineStart - 2, 2) === '\r\n' ? 2 : 1) : lineStart;
  const to = last ? lineEnd : doc.getLineStart(line + 1);
  const caret = last ? from : lineStart;
  return { start: from, length: to - from, text: '', anchor: caret, caret };
}

/** Shift+Enter: a single line break (the note's line ending) that never continues a list or quote. */
export function softBreakEdit(sel: Selection, doc?: TextDocument): Edit {
  return replaceSelection(sel, doc ? lineEnding(doc) : '\n');
}

// ----- Line transforms -----

interface Splice {
  readonly at: number;
  readonly remove: number;
  readonly insert: string;
}

/**
 * Apply one splice per line over `[firstLine, lastLine]`, as one edit that maps the selection's ends through
 * the splices, so the caret stays with the text it was next to.
 */
function spliceLines(
  doc: TextDocument,
  sel: Selection,
  firstLine: number,
  lastLine: number,
  splice: (line: string, index: number) => Splice | null,
): Edit | null {
  const regionStart = doc.getLineStart(firstLine);
  const regionEnd = doc.getLineEnd(lastLine);
  const pieces: string[] = [];
  const shifts: { lineStart: number; s: Splice }[] = [];
  let changed = false;
  for (let i = firstLine; i <= lastLine; i++) {
    const text = doc.getLineText(i);
    const s = splice(text, i);
    if (s && (s.remove > 0 || s.insert.length > 0)) {
      changed = true;
      pieces.push(text.slice(0, s.at) + s.insert + text.slice(s.at + s.remove));
      shifts.push({ lineStart: doc.getLineStart(i), s });
    } else {
      pieces.push(text);
    }
  }
  if (!changed) return null;

  const map = (offset: number): number => {
    let delta = 0;
    for (const { lineStart, s } of shifts) {
      const at = lineStart + s.at;
      if (offset < at) break;
      if (offset >= at + s.remove) delta += s.insert.length - s.remove;
      else return at + delta + s.insert.length;
    }
    return offset + delta;
  };
  return {
    start: regionStart,
    length: regionEnd - regionStart,
    text: pieces.join('\n'),
    anchor: map(sel.anchor),
    caret: map(sel.caret),
  };
}

function selectedLines(doc: TextDocument, sel: Selection): [number, number] {
  const a = lineOf(doc, selectionStart(sel));
  let b = lineOf(doc, selectionEnd(sel));
  // A selection ending at the very start of a line doesn't include that line.
  if (b > a && selectionEnd(sel) === doc.getLineStart(b)) b--;
  return [a, b];
}

// ----- Tab / Shift+Tab -----

/**
 * Tab: indent list items or a multi-line selection; elsewhere insert one indent at the caret (PRD §10.1).
 * Blank lines in a multi-line selection stay blank, so a selection of only blank lines changes nothing (null).
 */
export function indentEdit(doc: TextDocument, sel: Selection, indent = defaultIndent): Edit | null {
  const [a, b] = selectedLines(doc, sel);
  const isList = parseLinePrefix(doc.getLineText(a)).hasList;
  if (a === b && !isList) return replaceSelection(sel, indent);
  const edit = spliceLines(doc, sel, a, b, (text) =>
    contentOf(text).length === 0 && a !== b ? null : { at: indentColumn(text), remove: 0, insert: indent },
  );
  return edit ? withRenumber(doc, edit, [a, b + 1], 'nested') : null;
}

/**
 * Where a line's indent goes: the line start, or for a list item in a quote, after the quote marker and the one
 * space that follows it (`> - b` indents to `>     - b`), so the item nests inside the quote.
 */
function indentColumn(text: string): number {
  const p = parseLinePrefix(text);
  return p.hasQuote && p.hasList ? Math.min(quoteMarkerEnd(text, p) + 1, p.markerStart) : 0;
}

/** The column just past the last `>` of a quoted line's prefix. */
function quoteMarkerEnd(text: string, p: LinePrefix): number {
  return p.indent + p.quote.lastIndexOf('>') + 1;
}

/** Whether a quoted list item is nested inside its quote: more than one space or a tab after the last `>`. */
function nestedInQuote(text: string, p: LinePrefix): boolean {
  return p.hasQuote && p.hasList && p.markerStart - quoteMarkerEnd(text, p) > 1;
}

/**
 * Shift+Tab: remove one indent step (a tab, or up to `indent.length` spaces) from each selected line. A list
 * item already at the top level loses its marker instead (bullet or number and any task box), keeping its
 * quote, as Backspace at the start of its text does (PRD §10.1).
 */
export function outdentEdit(doc: TextDocument, sel: Selection, indent = defaultIndent): Edit | null {
  const [a, b] = selectedLines(doc, sel);
  let stripped = false;
  const edit = spliceLines(doc, sel, a, b, (text) => {
    // A list item nested in a quote outdents after the quote marker, keeping the space that follows `>`.
    const p = parseLinePrefix(text);
    const at = nestedInQuote(text, p) ? quoteMarkerEnd(text, p) + 1 : 0;
    if (text.charAt(at) === '\t') return { at, remove: 1, insert: '' };
    let n = 0;
    while (n < indent.length && text.charAt(at + n) === ' ' && (at === 0 || at + n < p.markerStart)) n++;
    if (n > 0) return { at, remove: n, insert: '' };
    if (!p.hasList) return null;
    stripped = true;
    return { at: p.markerStart, remove: p.length - p.markerStart, insert: '' };
  });
  return edit ? withRenumber(doc, edit, [a, b + 1], stripped ? 'all' : 'nested') : null;
}

// ----- Ordered-list renumbering -----

/**
 * Fold ordered-list renumbering into `edit` (PRD §10.1), so typing an item or changing its depth leaves the
 * numbers right in the same undo step. `lines` are lines of the edited document whose lists to check; by
 * default the caret's line and the line after it. With `restart: 'nested'` (Tab and Shift+Tab), a nested list
 * that one of those lines now starts counts from 1, so an item indented under its parent becomes its first
 * child instead of keeping its old place in the outer count. With `'all'`, any list one of those lines now
 * starts counts from 1 (the items left after an item loses its marker).
 */
export function withRenumber(
  doc: TextDocument,
  edit: Edit,
  lines?: readonly number[],
  restart: 'nested' | 'all' | false = false,
): Edit {
  const after = applyEditTo(doc, edit);
  const all: string[] = [];
  for (let i = 0; i < after.lineCount; i++) all.push(after.getLineText(i));
  const caretLine = after.getPosition(edit.caret).line;
  const targets = lines ?? [caretLine, caretLine + 1];

  let changed = false;
  for (const target of targets) {
    if (target < 0 || target >= all.length) continue;
    const start = listStart(all, target);
    if (start === null) continue;
    const fromOne =
      start === target && (restart === 'all' || (restart === 'nested' && nestedListStart(all, start)));
    const r = renumberOrderedList(all, start, fromOne ? 1 : undefined);
    if (!r) continue;
    all.splice(r.startLine, r.lines.length, ...r.lines);
    changed = true;
  }
  if (!changed) return edit;

  const oldText = doc.getText();
  const newText = all.join('\n');
  const mapEnd = (offset: number): number => {
    // Renumbering can widen a number (9 → 10): shift an offset by the length change of its line before it.
    const pos = after.getPosition(offset);
    const delta = all[pos.line]!.length - after.getLineText(pos.line).length;
    const p = parseLinePrefix(after.getLineText(pos.line));
    let base = 0;
    for (let i = 0; i < pos.line; i++) base += all[i]!.length + 1;
    return base + (pos.column > p.markerStart ? pos.column + delta : pos.column);
  };
  let p = 0;
  const max = Math.min(oldText.length, newText.length);
  while (p < max && oldText.charCodeAt(p) === newText.charCodeAt(p)) p++;
  let s = 0;
  while (
    s < max - p &&
    oldText.charCodeAt(oldText.length - 1 - s) === newText.charCodeAt(newText.length - 1 - s)
  ) {
    s++;
  }
  return {
    start: p,
    length: oldText.length - p - s,
    text: newText.slice(p, newText.length - s),
    anchor: mapEnd(edit.anchor),
    caret: mapEnd(edit.caret),
  };
}

/**
 * Whether the ordered item at `line`, which starts its list, directly follows another list item: a shallower
 * one it is the first child of, or a bulleted one at its own level.
 */
function nestedListStart(lines: readonly string[], line: number): boolean {
  if (line === 0) return false;
  const p = parseLinePrefix(lines[line]!);
  const q = parseLinePrefix(lines[line - 1]!);
  return q.hasList && q.quote === p.quote && q.markerStart <= p.markerStart;
}

/** The first line of the ordered list containing `line`, or null when it is not an ordered item. */
function listStart(lines: readonly string[], line: number): number | null {
  const p = parseLinePrefix(lines[line]!);
  if (p.list !== 'ordered') return null;
  let i = line;
  for (let j = line - 1; j >= 0; j--) {
    const q = parseLinePrefix(lines[j]!);
    if (nestedUnder(q, p, lines[j]!)) continue; // nested under an earlier item of this list
    if (q.list !== 'ordered' || q.indent !== p.indent || q.quote !== p.quote) break;
    i = j;
  }
  return i;
}

/**
 * A space typed right after a number and `.` or `)` at the start of a line (`1.|` + space) makes the line a
 * numbered item. When it lands right above or below a numbered list it joins that list, and the list renumbers
 * in the same step (PRD §10.1). Null anywhere else, so the space is typed as usual.
 */
export function orderedMarkerSpaceEdit(doc: TextDocument, sel: Selection): Edit | null {
  if (!isCollapsed(sel)) return null;
  const line = lineOf(doc, sel.caret);
  const lineStart = doc.getLineStart(line);
  const col = sel.caret - lineStart;
  const text = doc.getLineText(line);
  const p = parseLinePrefix(text.slice(0, col) + ' ' + text.slice(col));
  if (p.list !== 'ordered' || p.afterMarker !== col + 1) return null;
  const edit = replaceSelection(sel, ' ');
  const renumbered = withRenumber(doc, edit, [line]);
  return renumbered === edit ? null : renumbered;
}

// ----- Auto-pairing -----

const closers: Record<string, string> = { '*': '*', _: '_', '`': '`', '[': ']', '(': ')' };
const symmetric = new Set(['*', '_', '`']);

function isWordChar(c: string): boolean {
  return c.length > 0 && /[\p{L}\p{Nd}_]/u.test(c);
}

/** Only indentation and quote markers before the caret: a `*`, `_` or `` ` `` here starts a list, rule or fence. */
function atLinePrefix(before: string): boolean {
  return /^[ \t]*(?:>[ \t]*)*$/.test(before);
}

/**
 * Typing `ch` (PRD §10.1): wrap a selection in a pair, insert an empty pair at a word start, or step over a
 * closer that is already there. Returns null for an ordinary insert.
 *
 * `*`, `_` and `` ` `` don't pair where they are more often literal: at the start of a line (`* item`, `---`,
 * a fence), right after the same character (the second and third backtick of a fence), or after a letter or
 * digit. Inside an empty pair the same character makes a double pair (`*|*` + `*` is `**|**`, bold), and a
 * space typed right after a lone opener drops its closer (`2 *|*` + space is `2 * |`).
 */
export function typeCharEdit(doc: TextDocument, sel: Selection, ch: string): Edit | null {
  const close = closers[ch];
  if (!isCollapsed(sel)) {
    if (!close) return null;
    const start = selectionStart(sel);
    const inner = doc.getText(start, selectionLength(sel));
    if (inner.includes('\n') && !symmetric.has(ch)) return null;
    return {
      start,
      length: inner.length,
      text: ch + inner + close,
      anchor: start + 1,
      caret: start + 1 + inner.length,
    };
  }

  const at = sel.caret;
  const line = lineOf(doc, at);
  const lineStart = doc.getLineStart(line);
  const text = contentOf(doc.getLineText(line));
  const col = at - lineStart;
  const prev = text.charAt(col - 1);
  const next = text.charAt(col);

  // Step over a closer that's already there (`(x|)` + `)`, `**b*|*` + `*`), but not out of an empty symmetric
  // pair (`*|*` + `*` makes `**|**`, the start of bold). A `*` after a word is a closer, not an empty pair.
  const emptyPair = symmetric.has(ch) && prev === ch && !isWordChar(text.charAt(col - 2));
  if ((ch === ')' || ch === ']' || symmetric.has(ch)) && next === ch && !emptyPair) {
    return { start: at, length: 0, text: '', anchor: at + 1, caret: at + 1 };
  }
  // A space right after a lone auto-paired opener (`*|*`, not `**|**`): the opener was literal after all.
  if (
    ch === ' ' &&
    symmetric.has(prev) &&
    next === prev &&
    text.charAt(col - 2) !== prev &&
    text.charAt(col + 1) !== prev &&
    !isWordChar(text.charAt(col - 2)) &&
    !isWordChar(text.charAt(col + 1))
  ) {
    return { start: at, length: 1, text: ' ', anchor: at + 1, caret: at + 1 };
  }
  if (!close) return null;
  const nextFree = next === '' || /\s/.test(next) || ')]}*_`'.includes(next);
  if (!nextFree) return null;
  if (symmetric.has(ch)) {
    if (isWordChar(prev) || atLinePrefix(text.slice(0, col))) return null;
    if (prev === ch && next !== ch) return null; // the next char of a run: `**`, a fence
  }
  return { start: at, length: 0, text: ch + close, anchor: at + 1, caret: at + 1 };
}

/** Backspace inside an empty pair (`(|)`, `*|*`) removes both halves; null otherwise. */
export function backspacePairEdit(doc: TextDocument, sel: Selection): Edit | null {
  if (!isCollapsed(sel) || sel.caret === 0 || sel.caret >= doc.length) return null;
  const prev = doc.charAt(sel.caret - 1);
  const next = doc.charAt(sel.caret);
  if (closers[prev] !== next) return null;
  const at = sel.caret - 1;
  return { start: at, length: 2, text: '', anchor: at, caret: at };
}

// ----- Inline formatting -----

/** The word around `col` in `text` (letters, digits, `_`), or null when the caret isn't in or next to one. */
export function wordAt(text: string, col: number): { start: number; end: number } | null {
  let a = col;
  let b = col;
  while (a > 0 && isWordChar(text.charAt(a - 1))) a--;
  while (b < text.length && isWordChar(text.charAt(b))) b++;
  return a === b ? null : { start: a, end: b };
}

/**
 * ⌘B / ⌘I / ⌘E and friends: wrap the selection (or the word at the caret) in `marker`, or unwrap it when it is
 * already wrapped. With no word, insert an empty pair with the caret between.
 */
export function toggleInlineEdit(doc: TextDocument, sel: Selection, marker: string): Edit {
  const m = marker.length;
  let a = selectionStart(sel);
  let b = selectionEnd(sel);
  const collapsed = a === b;
  if (collapsed) {
    const line = lineOf(doc, a);
    const lineStart = doc.getLineStart(line);
    const w = wordAt(contentOf(doc.getLineText(line)), a - lineStart);
    if (!w) return { start: a, length: 0, text: marker + marker, anchor: a + m, caret: a + m };
    a = lineStart + w.start;
    b = lineStart + w.end;
  }
  const keep = (start: number, end: number): Pick<Edit, 'anchor' | 'caret'> =>
    collapsed
      ? { anchor: start + (sel.caret - a), caret: start + (sel.caret - a) }
      : { anchor: start, caret: end };

  // Unwrap markers just outside the range: **|word|**.
  const before = a >= m ? doc.getText(a - m, m) : '';
  const after = b + m <= doc.length ? doc.getText(b, m) : '';
  if (before === marker && after === marker && !extendsRun(doc, a - m, b + m, marker)) {
    const inner = doc.getText(a, b - a);
    return { start: a - m, length: b - a + 2 * m, text: inner, ...keep(a - m, b - m) };
  }
  // Unwrap markers just inside the range: |**word**|.
  const inner = doc.getText(a, b - a);
  if (inner.length >= 2 * m && inner.startsWith(marker) && inner.endsWith(marker)) {
    const stripped = inner.slice(m, inner.length - m);
    return { start: a, length: inner.length, text: stripped, anchor: a, caret: a + stripped.length };
  }
  return { start: a, length: b - a, text: marker + inner + marker, ...keep(a + m, b + m) };
}

/** True when the marker around a range is part of a longer run (`*` inside `**`), so it isn't ours to remove. */
function extendsRun(doc: TextDocument, openAt: number, closeEnd: number, marker: string): boolean {
  const c = marker.charAt(0);
  const left = openAt > 0 ? doc.charAt(openAt - 1) : '';
  const right = closeEnd < doc.length ? doc.charAt(closeEnd) : '';
  return marker.length === 1 && (c === '*' || c === '_') && left === c && right === c;
}

/** ⌘K: make the selection a link and put the caret where the URL goes; a selected URL becomes the target. */
export function linkEdit(doc: TextDocument, sel: Selection): Edit {
  const start = selectionStart(sel);
  const text = doc.getText(start, selectionLength(sel));
  if (/^(https?:\/\/|mailto:)\S+$/.test(text)) {
    return { start, length: text.length, text: `[](${text})`, anchor: start + 1, caret: start + 1 };
  }
  if (text.length === 0) return { start, length: 0, text: '[]()', anchor: start + 1, caret: start + 1 };
  const caret = start + text.length + 3;
  return { start, length: text.length, text: `[${text}]()`, anchor: caret, caret };
}

// ----- Headings -----

/** ⌘1–6 sets the heading level of the selected lines; the same level again (or 0) makes them paragraphs. */
export function headingEdit(doc: TextDocument, sel: Selection, level: number): Edit | null {
  const [a, b] = selectedLines(doc, sel);
  const current = headingLevelOf(doc.getLineText(a));
  const target = current === level ? 0 : level;
  return spliceLines(doc, sel, a, b, (text) => {
    const m = /^#{1,6}(?:[ \t]+|$)/.exec(text);
    const remove = m ? m[0].length : 0;
    const insert = target > 0 ? '#'.repeat(target) + ' ' : '';
    return { at: 0, remove, insert };
  });
}

function headingLevelOf(line: string): number {
  const m = /^(#{1,6})(?:[ \t]|$)/.exec(line);
  return m ? m[1]!.length : 0;
}

// ----- Tasks -----

/**
 * ⌘L: toggle the task on each selected line between not started and done. A list item gains a box; a plain
 * line becomes a task item.
 */
export function toggleTaskEdit(doc: TextDocument, sel: Selection): Edit | null {
  const [a, b] = selectedLines(doc, sel);
  return spliceLines(doc, sel, a, b, (text) => {
    if (contentOf(text).trim().length === 0 && a !== b) return null;
    const p = parseLinePrefix(text);
    if (p.hasTask) return { at: p.taskMarkColumn, remove: 1, insert: taskMark(toggledTaskState(p.task)) };
    if (p.hasList) return { at: p.afterMarker, remove: 0, insert: '[ ] ' };
    return { at: p.markerStart, remove: 0, insert: '- [ ] ' };
  });
}

/**
 * ⌥⌘L: step the tasks on the selected lines to the next status (not started, in progress, done, and round
 * again). Every selected task lands on the status after the first one's, so a mixed selection ends up alike.
 * Lines without a box stay as they are; null when no selected line has one.
 */
export function nextTaskStatusEdit(doc: TextDocument, sel: Selection): Edit | null {
  const [a, b] = selectedLines(doc, sel);
  let next: TaskState | null = null;
  for (let i = a; i <= b && next === null; i++) {
    const p = parseLinePrefix(doc.getLineText(i));
    if (p.hasTask) next = taskStateOrder[(taskStateOrder.indexOf(p.task) + 1) % taskStateOrder.length]!;
  }
  if (next === null) return null;
  const state = next;
  return spliceLines(doc, sel, a, b, (text) => {
    const p = parseLinePrefix(text);
    if (!p.hasTask || p.task === state) return null;
    return { at: p.taskMarkColumn, remove: 1, insert: taskMark(state) };
  });
}

/** Set the task on `line` to `state` (a checkbox click, the task picker). Null when the line has no task. */
export function setTaskStateEdit(
  doc: TextDocument,
  sel: Selection,
  line: number,
  state: TaskState,
): Edit | null {
  const p = parseLinePrefix(doc.getLineText(line));
  if (!p.hasTask) return null;
  return spliceLines(doc, sel, line, line, () => ({
    at: p.taskMarkColumn,
    remove: 1,
    insert: taskMark(state),
  }));
}

/** One item of a bulleted list: its first line, its last (nested lines included), and whether it's done. */
interface ListItem {
  readonly first: number;
  readonly last: number;
  readonly done: boolean;
}

/**
 * The items of the list that `line` is an item of (its own level only), or null: a bulleted list, or with
 * `anyKind` a numbered one too.
 */
function listItemsAround(doc: TextDocument, line: number, anyKind = false): ListItem[] | null {
  const p = parseLinePrefix(doc.getLineText(line));
  if (!p.hasList || (p.list !== 'unordered' && !anyKind)) return null;
  const sibling = (i: number) => {
    const q = parseLinePrefix(doc.getLineText(i));
    return q.hasList && q.list === p.list && q.quote === p.quote && q.markerStart === p.markerStart;
  };
  // A nested line: not blank, in the same quote, and starting right of this level's marker.
  const nested = (i: number) => {
    const text = doc.getLineText(i);
    const q = parseLinePrefix(text);
    return (
      text.slice(q.markerStart).trim().length > 0 && q.quote === p.quote && q.markerStart > p.markerStart
    );
  };
  let first = line;
  for (let i = line - 1; i >= 0; i--) {
    if (sibling(i)) first = i;
    else if (!nested(i)) break;
  }
  const items: ListItem[] = [];
  for (let i = first; i < doc.lineCount && sibling(i);) {
    let last = i;
    while (last + 1 < doc.lineCount && nested(last + 1)) last++;
    items.push({ first: i, last, done: parseLinePrefix(doc.getLineText(i)).taskChecked });
    i = last + 1;
  }
  return items;
}

/** A list rewritten with its items in a new order: the range it covers, its new text, and where offsets go. */
interface Reordered {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly map: (offset: number) => number;
}

/**
 * Rewrite the list `items` in the order `order` (the same items), each keeping its nested lines. In a
 * numbered list the numbers stay with the positions, so the list still counts up from where it started.
 * Item text moves and line breaks stay with the positions, as in `moveLinesEdit`, so a CRLF note's last
 * line (which has no break of its own) can move up without mixing endings.
 */
function reorderItems(doc: TextDocument, items: readonly ListItem[], order: readonly ListItem[]): Reordered {
  const start = doc.getLineStart(items[0]!.first);
  const end = doc.getLineEnd(items[items.length - 1]!.last);
  const numbers = items.map((it) => parseLinePrefix(doc.getLineText(it.first)));
  // The break after each position; the range ends before the last item's `\n`, so only its `\r` is in it.
  const breaks = items.map((it, k) => {
    const cr = doc.getLineText(it.last).endsWith('\r');
    return k < items.length - 1 ? (cr ? '\r\n' : '\n') : cr ? '\r' : '';
  });
  let at = start;
  const placed = order.map((it, k) => {
    const a = doc.getLineStart(it.first);
    const b = doc.getLineStart(it.last) + contentOf(doc.getLineText(it.last)).length;
    let body = doc.getText(a, b - a);
    // Renumber: the item takes the number of the position it lands in.
    const p = parseLinePrefix(doc.getLineText(it.first));
    let numberEnd = 0;
    let delta = 0;
    if (p.list === 'ordered' && numbers[k]!.list === 'ordered') {
      const digits = String(numbers[k]!.number).padStart(numbers[k]!.digitCount, '0');
      const from = p.markerStart;
      numberEnd = from + p.digitCount;
      delta = digits.length - p.digitCount;
      body = body.slice(0, from) + digits + body.slice(numberEnd);
    }
    const to = at;
    at += body.length + breaks[k]!.length;
    return { a, b, to, body, numberEnd, delta };
  });
  return {
    start,
    end,
    text: placed.map((pl, k) => pl.body + breaks[k]!).join(''),
    map: (o) => {
      const hit = placed.find((pl) => o >= pl.a && o <= pl.b);
      if (!hit) return o;
      const rel = o - hit.a;
      return hit.to + (rel >= hit.numberEnd ? rel + hit.delta : Math.min(rel, hit.numberEnd + hit.delta));
    },
  };
}

/**
 * "Move ticked tasks to the bottom" (PRD §10.1): reorder the bulleted lists holding `lines` so each list's
 * done tasks follow the others, every item keeping its nested lines and the two groups keeping their order.
 * The selection moves with the text it was in. Null when every list is already in that order.
 */
export function sortTasksEdit(doc: TextDocument, sel: Selection, lines: readonly number[]): Edit | null {
  const pieces: Reordered[] = [];
  const seen = new Set<number>();
  for (const line of lines) {
    const items = listItemsAround(doc, line);
    if (!items || items.length < 2 || seen.has(items[0]!.first)) continue;
    seen.add(items[0]!.first);
    const order = [...items.filter((it) => !it.done), ...items.filter((it) => it.done)];
    if (order.every((it, i) => it === items[i])) continue;
    pieces.push(reorderItems(doc, items, order));
  }
  if (pieces.length === 0) return null;
  pieces.sort((x, y) => x.start - y.start);
  const start = pieces[0]!.start;
  const end = pieces[pieces.length - 1]!.end;
  let text = '';
  let at = start;
  for (const pc of pieces) {
    text += doc.getText(at, pc.start - at) + pc.text;
    at = pc.end;
  }
  const map = (o: number) => pieces.find((pc) => o >= pc.start && o <= pc.end)?.map(o) ?? o;
  return { start, length: end - start, text, anchor: map(sel.anchor), caret: map(sel.caret) };
}

/**
 * ⌥⌘↑ / ⌥⌘↓: move the list item the selection is in (or the items it spans) to the top or bottom of its list,
 * with its nested lines. Works in bulleted, numbered and task lists; a numbered list is renumbered. The
 * selection moves with the item. Null outside a list item, or when the item is already there.
 */
export function moveItemsToEdgeEdit(doc: TextDocument, sel: Selection, dir: -1 | 1): Edit | null {
  const [a, b] = selectedLines(doc, sel);
  const items = listItemsAround(doc, a, true);
  if (!items) return null;
  const i0 = items.findIndex((it) => a >= it.first && a <= it.last);
  const i1 = items.findIndex((it) => b >= it.first && b <= it.last);
  if (i0 < 0 || i1 < 0) return null;
  if ((dir < 0 && i0 === 0) || (dir > 0 && i1 === items.length - 1)) return null;
  const moving = items.slice(i0, i1 + 1);
  const rest = [...items.slice(0, i0), ...items.slice(i1 + 1)];
  const r = reorderItems(doc, items, dir < 0 ? [...moving, ...rest] : [...rest, ...moving]);
  return {
    start: r.start,
    length: r.end - r.start,
    text: r.text,
    anchor: r.map(sel.anchor),
    caret: r.map(sel.caret),
  };
}

/**
 * `edit` (a task state change) followed by sorting the lists it touched, as one undoable edit. Edits that
 * change the text's length (adding a box) are returned as they are.
 */
export function withTaskSort(doc: TextDocument, edit: Edit | null): Edit | null {
  if (!edit || edit.text.length !== edit.length) return edit;
  const after = applyEditTo(doc, edit);
  const first = after.getPosition(edit.start).line;
  const last = after.getPosition(edit.start + edit.text.length).line;
  const lines = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const sort = sortTasksEdit(after, { anchor: edit.anchor, caret: edit.caret }, lines);
  if (!sort) return edit;
  const start = Math.min(edit.start, sort.start);
  const end = Math.max(edit.start + edit.length, sort.start + sort.length);
  const sorted = applyEditTo(after, sort);
  return {
    start,
    length: end - start,
    text: sorted.getText(start, end - start),
    anchor: sort.anchor,
    caret: sort.caret,
  };
}

/** ⇧⌘L: take the task box off each selected line, leaving the list item. */
export function removeTaskEdit(doc: TextDocument, sel: Selection): Edit | null {
  const [a, b] = selectedLines(doc, sel);
  return spliceLines(doc, sel, a, b, (text) => {
    const p = parseLinePrefix(text);
    if (!p.hasTask) return null;
    return { at: p.afterMarker, remove: p.length - p.afterMarker, insert: '' };
  });
}

// ----- Block formatting -----

function nonBlank(doc: TextDocument, a: number, b: number): number[] {
  const out: number[] = [];
  for (let i = a; i <= b; i++) if (contentOf(doc.getLineText(i)).trim().length > 0) out.push(i);
  return out.length > 0 ? out : [a];
}

/** Toggle a blockquote on the selected lines: remove one level when every line is quoted, else add one. */
export function quoteEdit(doc: TextDocument, sel: Selection): Edit | null {
  const [a, b] = selectedLines(doc, sel);
  const lines = nonBlank(doc, a, b);
  const allQuoted = lines.every((i) => /^[ \t]*>/.test(doc.getLineText(i)));
  return spliceLines(doc, sel, a, b, (text, i) => {
    if (!lines.includes(i)) return null;
    if (allQuoted) {
      const m = /^([ \t]*)> ?/.exec(text)!;
      const indent = m[1]!.length;
      return { at: indent, remove: m[0].length - indent, insert: '' };
    }
    return { at: 0, remove: 0, insert: '> ' };
  });
}

/**
 * Toggle a bulleted or numbered list on the selected lines: when every line already is that kind the markers
 * come off; otherwise each line gets (or switches to) that marker, numbered from 1.
 */
export function listEdit(doc: TextDocument, sel: Selection, kind: 'unordered' | 'ordered'): Edit | null {
  const [a, b] = selectedLines(doc, sel);
  const lines = nonBlank(doc, a, b);
  // A task isn't a plain bullet: ⌘. on `- [ ] x` makes it `- x`, not `[ ] x`.
  const all = lines.every((i) => {
    const p = parseLinePrefix(doc.getLineText(i));
    return p.list === kind && !(kind === 'unordered' && p.hasTask);
  });
  let n = 0;
  const edit = spliceLines(doc, sel, a, b, (text, i) => {
    if (!lines.includes(i)) return null;
    const p = parseLinePrefix(text);
    const marker = p.hasList ? p.afterMarker - p.markerStart : 0;
    // Taking the list off a task takes its box too, so no stray `[ ]` is left as text.
    const whole = p.hasTask ? p.length - p.markerStart : marker;
    if (all) return { at: p.markerStart, remove: whole, insert: '' };
    const remove = kind === 'unordered' ? whole : marker;
    n++;
    return { at: p.markerStart, remove, insert: kind === 'ordered' ? `${n}. ` : '- ' };
  });
  // New numbered items join a numbered list right above or below them, and that list renumbers.
  return edit && kind === 'ordered' && !all ? withRenumber(doc, edit, [a]) : edit;
}

/**
 * ⇧⌘E: fence the selected lines as a code block, or open an empty one on a blank line. The fences' line breaks
 * are the note's, and the lines inside keep their bytes.
 */
export function codeBlockEdit(doc: TextDocument, sel: Selection): Edit {
  const [a, b] = selectedLines(doc, sel);
  const eol = lineEnding(doc);
  const start = doc.getLineStart(a);
  const end = doc.getLineStart(b) + contentOf(doc.getLineText(b)).length;
  const body = doc.getText(start, end - start);
  const inside = start + 3 + eol.length;
  if (isCollapsed(sel) && body.trim().length === 0) {
    return { start, length: end - start, text: '```' + eol + eol + '```', anchor: inside, caret: inside };
  }
  const text = '```' + eol + body + eol + '```';
  return { start, length: end - start, text, anchor: inside, caret: inside + body.length };
}

/** Insert a horizontal rule below the caret's line, as its own paragraph, with the note's line breaks. */
export function ruleEdit(doc: TextDocument, sel: Selection): Edit {
  const line = lineOf(doc, sel.caret);
  const eol = lineEnding(doc);
  const start = doc.getLineStart(line);
  const content = contentOf(doc.getLineText(line));
  const end = start + content.length;
  if (content.trim().length === 0) {
    const text = '---' + eol;
    return { start, length: end - start, text, anchor: start + text.length, caret: start + text.length };
  }
  const text = eol + eol + '---' + eol + eol;
  return { start: end, length: 0, text, anchor: end + text.length, caret: end + text.length };
}

/** The empty table Insert Table puts in: a header row and one row, two columns wide. */
const EMPTY_TABLE = ['|  |  |', '| --- | --- |', '|  |  |'];

/**
 * Insert Table: an empty two-by-two table with the caret in its first cell. On an empty line it takes the line;
 * after text it goes below it. A blank line keeps it apart from text above and below, which would otherwise
 * join the paragraph or the table.
 */
export function tableEdit(doc: TextDocument, sel: Selection): Edit {
  const line = lineOf(doc, sel.caret);
  const eol = lineEnding(doc);
  const start = doc.getLineStart(line);
  const content = contentOf(doc.getLineText(line));
  const end = start + content.length;
  const blank = (n: number) =>
    n < 0 || n >= doc.lineCount || contentOf(doc.getLineText(n)).trim().length === 0;
  const table = EMPTY_TABLE.join(eol) + (blank(line + 1) ? '' : eol);
  const empty = content.trim().length === 0;
  const before = empty ? (blank(line - 1) ? '' : eol) : eol + eol;
  const at = empty ? start : end;
  const caret = at + before.length + 2;
  return { start: at, length: empty ? end - start : 0, text: before + table, anchor: caret, caret };
}

// ----- Line operations -----

/**
 * ⌘D: duplicate the selected lines below themselves; the selection moves to the copy. The copy keeps its
 * bytes, and the break before it is the document's line ending (the last line of a file has none of its own).
 */
export function duplicateLinesEdit(doc: TextDocument, sel: Selection): Edit {
  const [a, b] = selectedLines(doc, sel);
  const start = doc.getLineStart(a);
  const end = doc.getLineEnd(b);
  const block = doc.getText(start, end - start);
  // A CRLF line already holds its `\r` before `end`, so the copy goes between that and the `\n`.
  const text = (block.endsWith('\r') ? '\n' : lineEnding(doc)) + block;
  return { start: end, length: 0, text, anchor: sel.anchor + text.length, caret: sel.caret + text.length };
}

/** ⇧⌘K: delete the selected lines. */
export function deleteLinesEdit(doc: TextDocument, sel: Selection): Edit {
  const [a, b] = selectedLines(doc, sel);
  let start = doc.getLineStart(a);
  let end = doc.getLineEnd(b);
  if (b + 1 < doc.lineCount) end = doc.getLineStart(b + 1);
  // The last line goes with the line break before it, both halves of a CRLF.
  else if (a > 0) start = doc.getLineStart(a - 1) + contentOf(doc.getLineText(a - 1)).length;
  return { start, length: end - start, text: '', anchor: start, caret: start };
}

/**
 * ⌥↑ / ⌥↓: move the selected lines past their neighbour; the selection moves with them. Line contents move
 * and line breaks stay where they are, so a CRLF file stays CRLF and the file's last line keeps its lack of
 * a terminator wherever the moved lines land.
 */
export function moveLinesEdit(doc: TextDocument, sel: Selection, dir: -1 | 1): Edit | null {
  const [a, b] = selectedLines(doc, sel);
  if ((dir < 0 && a === 0) || (dir > 0 && b === doc.lineCount - 1)) return null;
  const lo = dir < 0 ? a - 1 : a;
  const hi = dir < 0 ? b : b + 1;
  const n = hi - lo + 1;
  const contents: string[] = [];
  // The break after each position. The region ends before the last line's `\n`, so only its `\r` is in it.
  const breaks: string[] = [];
  for (let i = lo; i <= hi; i++) {
    const t = doc.getLineText(i);
    const cr = t.endsWith('\r');
    contents.push(cr ? t.slice(0, -1) : t);
    breaks.push(i < hi ? (cr ? '\r\n' : '\n') : cr ? '\r' : '');
  }
  // The old line (relative to `lo`) drawn at each new position: the neighbour swaps to the block's far side.
  const order: number[] = [];
  if (dir < 0) {
    for (let r = 1; r < n; r++) order.push(r);
    order.push(0);
  } else {
    order.push(n - 1);
    for (let r = 0; r < n - 1; r++) order.push(r);
  }
  const regionStart = doc.getLineStart(lo);
  const newStart = new Array<number>(n);
  let text = '';
  let afterBlock = regionStart;
  for (let k = 0; k < n; k++) {
    const r = order[k]!;
    newStart[r] = regionStart + text.length;
    text += contents[r]! + breaks[k]!;
    // Past the block's line break; a trailing `\r` is half of a CRLF whose `\n` follows the region.
    if (r === b - lo) afterBlock = regionStart + text.length + (breaks[k] === '\r' ? 1 : 0);
  }
  const map = (offset: number): number => {
    const p = doc.getPosition(offset);
    if (p.line < a || p.line > b) return afterBlock; // a selection ending at the start of the next line
    const r = p.line - lo;
    return newStart[r]! + Math.min(p.column, contents[r]!.length);
  };
  return {
    start: regionStart,
    length: doc.getLineEnd(hi) - regionStart,
    text,
    anchor: map(sel.anchor),
    caret: map(sel.caret),
  };
}
