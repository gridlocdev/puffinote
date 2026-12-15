import { type Cancel, nextFrame } from '../schedule.ts';
import { blockAtLine, toggledTaskState, parseLinePrefix } from '@puffinote/markdown';
import { isCollapsed, selectionEnd, selectionStart, type UndoRun } from '@puffinote/text';
import { KEYBOARD_TRACKPAD_EVENT, type KeyboardTrackpadDetail, clampToBox } from './keyboardTrackpad.ts';
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { JSX } from 'preact';
import { CommandCatalog } from '../commands/command.ts';
import { isMac } from '../commands/shortcut.ts';
import { selectionHtml, showsPictures } from './copy.ts';
import {
  orderedMarkerSpaceEdit,
  pasteText,
  setTaskStateEdit,
  withTaskSort,
  typeCharEdit,
  withLineEnding,
} from './commands.ts';
import { markdownCommandSpecs } from './editorCommands.ts';
import type { EditorState } from './editorState.ts';
import {
  caretBox,
  firstRowEndingBelow,
  hitTest,
  lineSelectionRects,
  selectedPictureRects,
  textRanges,
} from './geometry.ts';
import { lineAnnouncement, renderLine, snapOutOfConcealed, typingColumn } from './lineRender.ts';
import { buildRows, codeToCopy } from './rows.ts';
import { richDelete } from './richDelete.ts';
import {
  askAndWriteLink,
  linkCovering,
  linkMarkdown,
  replaceLink,
  type AskLink,
  type LinkAt,
} from './links.ts';
import { settleMs, useSettled } from './settled.ts';
import { LineView } from './LineView.tsx';
import {
  graphemeColumn,
  caretMotion,
  lineStartFor,
  textStartIn,
  type CaretLayout,
  type CaretUnit,
  lineDeleteStart,
  lineContentEnd,
  wordRangeAt,
} from './motion.ts';
import { matchesBetween, type TextRange } from './find.ts';
import {
  composedText,
  compositionStart,
  emptyMirror,
  keepsInput,
  mirrorFor,
  readInput,
  type InputMirror,
} from './hiddenInput.ts';
import { keyAction, leavesEditor, primaryHeld, undoRunFor } from './keys.ts';
import { carryLineCache, lineTextOf, type LineCache } from './lineCache.ts';
import { keepReveal, lineReveal, pictureCovering, type LineReveal, type PictureAt } from './reveal.ts';

export interface MarkdownEditorProps {
  readonly state: EditorState;
  /** Map an image reference to a URL the page can load (a notebook-relative path, say). */
  readonly resolveImage?: (url: string) => string;
  /** Open a link the user ⌘-clicked. Only http, https and mailto links reach it. */
  readonly openLink?: (url: string) => void;
  /**
   * Follow any other link the user ⌘-clicked: a relative link (`other.md`) or a wiki link, whose href is
   * `[[target]]` (PRD §10.3). Without it, those links do nothing.
   */
  readonly onFollowLink?: (href: string) => void;
  readonly autoFocus?: boolean;
  readonly placeholder?: string;
  /** Where to scroll on mount (a tab coming back). */
  readonly initialScrollTop?: number;
  readonly onScroll?: (top: number) => void;
  /** How large to draw the note (1 is 100%). A change re-measures the caret and selection. */
  readonly zoom?: number;
  /** Ticking a task done moves it below the open ones in its list (Settings: Move ticked tasks to the bottom). */
  readonly sortTasks?: boolean;
  /** A right-click (or Control-click on macOS): show the editing menu at that point, or a picture's menu. */
  readonly onContextMenu?: (at: EditorMenuPoint) => void;
  /**
   * Ask for a link's text and address (Insert Link and Edit Link… in Rich view, PRD §10.3). Resolves null on
   * Cancel. Without it, Insert Link writes `[]()` and links have no tap menu.
   */
  readonly onAskLink?: AskLink;
  /** A tap on a link in Rich view: show `items` (Open Link, Edit Link…, Remove Link) at that point. */
  readonly onLinkMenu?: (
    at: { readonly x: number; readonly y: number },
    items: readonly LinkMenuItem[],
  ) => void;
  /** A click on a drawn picture: show it in the picture preview (PRD §10.6). */
  readonly onOpenPicture?: (picture: PictureAt) => void;
  /**
   * Save pasted or dropped pictures and return the Markdown for each; without it, only text pastes. It reports
   * its own errors and never rejects.
   */
  readonly onPictures?: (files: readonly File[]) => Promise<readonly string[]>;
  /**
   * Copy or Cut of a selection that shows pictures (PRD §10.1): put `markdown` on the clipboard again with the
   * pictures themselves in its formatted copy. Called inside the copy event, so the clipboard write it starts
   * counts as the user's.
   */
  readonly onCopyPictures?: (markdown: string) => void;
  /** Shows a failure the editor can't recover from on its own (inserting dropped or pasted pictures). */
  readonly onError: (e: unknown) => void;
  /** Find in Note's matches to mark, and which one is current (PRD §10.7). */
  readonly findMatches?: { readonly matches: readonly TextRange[]; readonly current: number };
}

/** One choice in a link's tap menu. */
export interface LinkMenuItem {
  readonly label: string;
  readonly run: () => void;
}

/** Where the editor was right-clicked, and the picture under the pointer, if any. */
export interface EditorMenuPoint {
  readonly x: number;
  readonly y: number;
  readonly picture?: PictureAt;
}

const identity = (url: string): string => url;
const defaultOpen = (url: string): void => void window.open(url, '_blank', 'noopener,noreferrer');
/** The longest selection the hidden input mirrors as text; longer ones mirror as a stand-in. */
const maxMirrorLength = 2000;

/** Read by screen readers, never drawn. */
const visuallyHidden = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
} as const;

interface RowIndex {
  /** The line each row draws, in row order. */
  readonly lines: readonly number[];
  readonly rows: readonly HTMLElement[];
  readonly byLine: readonly (HTMLElement | undefined)[];
  readonly rowOfLine: readonly (number | undefined)[];
}

/** The picture files on the clipboard or in a drop. */
function pictureFiles(data: DataTransfer | null | undefined): File[] {
  return [...(data?.files ?? [])].filter((f) => f.type.startsWith('image/'));
}

let measureCanvas: HTMLCanvasElement | null = null;

/** How wide `text` is drawn in `el`'s font, in CSS pixels. */
function textWidth(el: HTMLElement, text: string): number {
  measureCanvas ??= document.createElement('canvas');
  const ctx = measureCanvas.getContext('2d');
  if (!ctx) return 0;
  const cs = getComputedStyle(el);
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return Math.ceil(ctx.measureText(text).width);
}

/** A box for each of `boxes` (places on the page), to put in a layer of the content that starts at `origin`. */
function drawBoxes(origin: DOMRect, boxes: readonly DOMRect[], className: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const r of boxes) {
    const div = document.createElement('div');
    div.className = className;
    div.style.transform = `translate(${r.left - origin.left}px, ${r.top - origin.top}px)`;
    div.style.width = `${r.width}px`;
    div.style.height = `${r.height}px`;
    frag.appendChild(div);
  }
  return frag;
}

/** The links a ⌘-click may open (PRD §10.3). */
export function isOpenableLink(url: string): boolean {
  return /^(https?:|mailto:)/i.test(url.trim());
}

/**
 * The live-preview Markdown editor (PRD §10). Built from scratch: lines render as DOM, a hidden textarea takes
 * keyboard, IME and clipboard input, and the caret and selection are drawn as an overlay from the offset ↔
 * visual map in `geometry.ts`.
 */
export function MarkdownEditor(props: MarkdownEditorProps) {
  const { state } = props;
  const resolveImage = props.resolveImage ?? identity;
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<HTMLDivElement>(null);
  /** Over the content: tints the pictures inside the selection, which hide the highlight drawn behind them. */
  const pictureTintRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLDivElement>(null);
  const goalX = useRef<number | null>(null);
  const composing = useRef(false);
  /** Where the open composition's text is in the note, and that text, while it is being written there. */
  const composed = useRef<{
    readonly start: number;
    readonly text: string;
    readonly started: boolean;
    /** A mirrored letter the note no longer has before the caret: left out of the input's value. */
    readonly strip: string;
  } | null>(null);
  /** What the hidden input holds besides new text: the selection, or the letter before the caret. */
  const mirrorRef = useRef<InputMirror>(emptyMirror);
  const revealCaret = useRef(false);
  /** The latest render's vertical move, for a move that finishes on the next frame. */
  const verticalRef = useRef<(dir: 1 | -1, extend: boolean) => void>(() => {});
  const stateRef = useRef(state);
  stateRef.current = state;
  const askLinkRef = useRef<AskLink | undefined>(undefined);
  askLinkRef.current = props.onAskLink;
  const sortTasksRef = useRef(false);
  sortTasksRef.current = props.sortTasks ?? false;
  const catalog = useMemo(
    () =>
      new CommandCatalog(
        markdownCommandSpecs({
          state: () => stateRef.current,
          focus: () => inputRef.current?.focus(),
          sortTasks: () => sortTasksRef.current,
          askLink: () => askLinkRef.current,
        }),
      ),
    [],
  );

  // Subscribing: reading the signals re-renders on any text, selection or mode change.
  void state.version.value;
  const sel = state.selection.value;
  const mode = state.mode.value;
  const shownPicture = state.shownPicture.value;
  const revealRequest = state.revealRequest.value;
  const seenReveal = useRef(revealRequest);
  const doc = state.document;
  const model = state.model;
  const blocks = state.blocks;

  // ----- Render the lines -----
  // Line texts, kept across renders and carried across edits, so a caret move re-reads nothing and a keystroke
  // re-reads only the lines it edited.
  const lineCache = useRef<LineCache>({ doc, texts: [] });
  lineCache.current = carryLineCache(lineCache.current, doc);
  const cache = lineCache.current;
  // Each active line's last reveal, by line key: a selection change that doesn't change what a line shows
  // hands its memoized row the same object (`keepReveal`).
  const revealCache = useRef(new Map<number, LineReveal>());
  const prevReveals = revealCache.current;
  const reveals = new Map<number, LineReveal>();
  const rows: JSX.Element[] = [];
  /** The line each row draws. */
  const rowLines: number[] = [];
  const lineTokens = (i: number) => model.lineTokensRelative(i);
  for (const row of buildRows(doc, blocks, (i) => lineTextOf(cache, i), lineTokens)) {
    const i = row.line;
    rowLines.push(i);
    const start = doc.getLineStart(i);
    const text = lineTextOf(cache, i);
    const tokens = lineTokens(i);
    const key = state.lineKey(i);
    let reveal = lineReveal(tokens, start, start + text.length, sel, shownPicture);
    if (reveal.lineActive) {
      reveal = keepReveal(prevReveals.get(key), reveal);
      reveals.set(key, reveal);
    }
    rows.push(
      <LineView
        key={key}
        index={i}
        text={text}
        tokens={tokens}
        reveal={reveal}
        mode={mode}
        block={row.block?.kind ?? null}
        listDepth={row.listDepth}
        resolveImage={resolveImage}
        copyCode={
          mode === 'raw' ? undefined : codeToCopy(row.block, i, (n) => lineTextOf(cache, n), lineTokens)
        }
      />,
    );
  }
  revealCache.current = reveals;

  // The row elements in order and by line, rebuilt only when the rows changed. Memoized rows that moved
  // (a line inserted above them) skip their render, so their `data-line` is renumbered here.
  const rowIndex = useRef<RowIndex>({ lines: [], rows: [], byLine: [], rowOfLine: [] });

  function indexRows(content: HTMLElement): void {
    const prev = rowIndex.current;
    const kids = content.children;
    const same =
      prev.lines.length === rowLines.length &&
      prev.rows.every((el, k) => el === kids[k]) &&
      prev.lines.every((l, k) => l === rowLines[k]);
    if (same) return;
    const rowEls: HTMLElement[] = new Array<HTMLElement>(rowLines.length);
    const byLine: (HTMLElement | undefined)[] = [];
    const rowOfLine: number[] = [];
    for (let k = 0; k < rowLines.length; k++) {
      const el = kids[k] as HTMLElement;
      const line = rowLines[k]!;
      const attr = String(line);
      if (el.getAttribute('data-line') !== attr) el.setAttribute('data-line', attr);
      rowEls[k] = el;
      byLine[line] = el;
      rowOfLine[line] = k;
    }
    rowIndex.current = { lines: rowLines, rows: rowEls, byLine, rowOfLine };
  }

  // ----- Caret, selection and the input's position, after the DOM is up to date -----
  const paintRef = useRef<() => void>(() => {});
  /** Put the caret and the input back over the caret's spot, after lines moved without a render. */
  const placeRef = useRef<() => void>(() => {});
  const keepCaretInViewRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const content = contentRef.current;
    const caretEl = caretRef.current;
    const layer = selectionRef.current;
    const input = inputRef.current;
    if (!content || !caretEl || !layer || !input) return;
    indexRows(content);
    const origin = content.getBoundingClientRect();

    const box = caretBoxAt(sel.caret);
    if (box) {
      const x = box.left - origin.left;
      const y = box.top - origin.top;
      caretEl.style.transform = `translate(${x}px, ${y}px)`;
      caretEl.style.height = `${box.height}px`;
      caretEl.style.display = '';
      input.style.transform = `translate(${x}px, ${y}px)`;
      // Restart the blink so the caret is solid right after it moves.
      caretEl.classList.remove('pn-blink');
      void caretEl.offsetWidth;
      caretEl.classList.add('pn-blink');
      if (seenReveal.current !== revealRequest) {
        seenReveal.current = revealRequest;
        centreInView(box);
      } else if (revealCaret.current) scrollIntoView(box);
    } else {
      caretEl.style.display = 'none';
    }
    revealCaret.current = false;

    placeRef.current = () => {
      const b = caretBoxAt(sel.caret);
      if (!b) return;
      const o = content.getBoundingClientRect();
      const t = `translate(${b.left - o.left}px, ${b.top - o.top}px)`;
      caretEl.style.transform = t;
      caretEl.style.height = `${b.height}px`;
      input.style.transform = t;
    };
    keepCaretInViewRef.current = () => {
      const b = caretBoxAt(sel.caret);
      if (b) scrollIntoView(b);
    };
    paintRef.current = () => paintSelection(content, layer);
    paintRef.current();
    // Mirror a non-empty selection in the input, selected, so the browser enables Copy and Cut (Safari
    // dispatches neither for an empty textarea selection). A long selection mirrors as one space: the copy
    // handler writes the real Markdown source either way, and typing replaces the mirror like any selection.
    // An empty selection mirrors the letter before the caret, so a press-and-hold accent can replace it.
    // Typing that still matches the note stays as it is: writing to the input drops keys on iOS (`hiddenInput.ts`).
    if (!composing.current) {
      const kept = keepsInput(input.value, doc, sel);
      const mirror: InputMirror = kept
        ? { kind: 'context', text: input.value }
        : mirrorFor(doc, sel, maxMirrorLength);
      mirrorRef.current = mirror;
      if (input.value !== mirror.text) input.value = mirror.text;
      const from = mirror.kind === 'selection' ? 0 : mirror.text.length;
      const to = mirror.text.length;
      if (input.selectionStart !== from || input.selectionEnd !== to) input.setSelectionRange(from, to);
    }
  });

  /**
   * Draw the selection highlight for the rows on screen (plus a screen of margin each way); scrolling repaints.
   * All rectangles are measured before the layer changes, so the browser lays out once, and a Select All on a
   * long note measures a few dozen lines instead of every one.
   */
  function paintSelection(content: HTMLElement, layer: HTMLElement): void {
    const tints = pictureTintRef.current;
    if (isCollapsed(sel)) {
      if (layer.firstChild) layer.replaceChildren();
      if (tints?.firstChild) tints.replaceChildren();
      return;
    }
    const { rows, rowOfLine, byLine } = rowIndex.current;
    const scroller = scrollerRef.current;
    const a = doc.getPosition(selectionStart(sel));
    const b = doc.getPosition(selectionEnd(sel));
    let first = a.line;
    let last = b.line;
    if (scroller && rows.length > 0) {
      const view = scroller.getBoundingClientRect();
      const margin = Math.max(view.height, 200);
      const top = firstRowEndingBelow(rows, view.top - margin);
      const bottom = firstRowEndingBelow(rows, view.bottom + margin);
      const lineOfRow = rowIndex.current.lines;
      first = Math.max(first, lineOfRow[Math.min(top, rows.length - 1)] ?? 0);
      last = Math.min(last, lineOfRow[Math.min(bottom, rows.length - 1)] ?? last);
    }
    const origin = content.getBoundingClientRect();
    const rects: DOMRect[] = [];
    const pictures: DOMRect[] = [];
    for (let line = first; line <= last; line++) {
      const el = byLine[line];
      if (!el || rowOfLine[line] === undefined || el.style.display === 'none') continue;
      const from = line === a.line ? a.column : 0;
      const to = line === b.line ? b.column : Number.MAX_SAFE_INTEGER;
      for (const r of lineSelectionRects(el, from, to, line < b.line)) rects.push(r);
      for (const r of selectedPictureRects(el, from, to)) pictures.push(r);
    }
    layer.replaceChildren(drawBoxes(origin, rects, 'pn-selection-rect'));
    tints?.replaceChildren(drawBoxes(origin, pictures, 'pn-selection-picture'));
  }

  const paintQueued = useRef(false);
  function onScrollerScroll(e: Event): void {
    repaintFindSoon();
    props.onScroll?.((e.currentTarget as HTMLElement).scrollTop);
    if (isCollapsed(sel) || paintQueued.current) return;
    paintQueued.current = true;
    nextFrame(() => {
      paintQueued.current = false;
      paintRef.current();
    });
  }

  useLayoutEffect(() => {
    if (props.initialScrollTop && scrollerRef.current) scrollerRef.current.scrollTop = props.initialScrollTop;
  }, []);

  // Lines can move with no render: off-screen lines take their real height a frame after a view change or
  // zoom (content-visibility), text rewraps when the window resizes, a picture loads. The content's size
  // changes with each, so redraw the caret and selection then.
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === 'undefined') return;
    let queued = false;
    const ro = new ResizeObserver(() => {
      if (queued) return;
      queued = true;
      nextFrame(() => {
        queued = false;
        placeRef.current();
        paintRef.current();
        paintFindRef.current();
      });
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, []);

  // The note's room shrinks while it has the caret (the on-screen keyboard rising, or its bar appearing): keep the
  // caret's line in view instead of leaving it under the keyboard until the next keystroke (PRD §6.5).
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver === 'undefined') return;
    let height = scroller.clientHeight;
    const ro = new ResizeObserver(() => {
      const shrank = scroller.clientHeight < height;
      height = scroller.clientHeight;
      if (shrank && document.activeElement === inputRef.current) keepCaretInViewRef.current();
    });
    ro.observe(scroller);
    return () => ro.disconnect();
  }, []);

  // The keyboard trackpad (keyboardTrackpad.ts): the caret goes where the trackpad points, or the selection
  // stretches there with a second finger.
  const trackpadRef = useRef<(e: CustomEvent<KeyboardTrackpadDetail>) => void>(() => {});
  trackpadRef.current = (e) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    e.preventDefault();
    const d = e.detail;
    const to = clampToBox(d, scroller.getBoundingClientRect());
    const offset = offsetAt(to.x, to.y);
    if (offset === null) return;
    const anchor = d.phase === 'extend' ? sel.anchor : offset;
    if (anchor === sel.anchor && offset === sel.caret) return;
    goalX.current = null;
    revealCaret.current = true;
    state.select(anchor, offset);
  };
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const on = (e: Event) => trackpadRef.current(e as CustomEvent<KeyboardTrackpadDetail>);
    input.addEventListener(KEYBOARD_TRACKPAD_EVENT, on);
    return () => input.removeEventListener(KEYBOARD_TRACKPAD_EVENT, on);
  }, []);

  // Find in Note's marks: boxes in a layer, as the selection, only for the rows in view and a screen above and below
  // them; scrolling draws the rest. Not the CSS Custom Highlight API: at each frame WebKit looks through the rest of
  // the note for text that can be selected, once for every mark, which took a second a key in a long note.
  const findMatches = props.findMatches;
  const paintFindRef = useRef<() => void>(() => {});
  paintFindRef.current = () => {
    const content = contentRef.current;
    const layer = findRef.current;
    if (!content || !layer) return;
    if (!findMatches || findMatches.matches.length === 0) {
      if (layer.firstChild) layer.replaceChildren();
      return;
    }
    const all: DOMRect[] = [];
    const current: DOMRect[] = [];
    const [firstLine, lastLine] = linesNearView();
    const [near, past] = matchesBetween(
      findMatches.matches,
      doc.getLineStart(firstLine),
      doc.getLineEnd(lastLine),
    );
    for (let i = near; i < past; i++) {
      const m = findMatches.matches[i]!;
      const a = doc.getPosition(m.start);
      const b = doc.getPosition(m.end);
      for (let line = a.line; line <= b.line; line++) {
        const el = lineEl(line);
        if (!el) continue;
        const from = line === a.line ? a.column : 0;
        const to = line === b.line ? b.column : doc.getLineEnd(line) - doc.getLineStart(line);
        for (const r of textRanges(el, from, to))
          (i === findMatches.current ? current : all).push(...r.getClientRects());
      }
    }
    // Measured first and drawn together, so the browser lays out once.
    const origin = content.getBoundingClientRect();
    const boxes = drawBoxes(origin, all, 'pn-find-mark');
    boxes.append(drawBoxes(origin, current, 'pn-find-mark pn-find-mark-current'));
    layer.replaceChildren(boxes);
  };
  useLayoutEffect(() => paintFindRef.current());
  const findFrame = useRef<Cancel | null>(null);
  function repaintFindSoon(): void {
    if (!findMatches || findFrame.current) return;
    findFrame.current = nextFrame(() => {
      findFrame.current = null;
      paintFindRef.current();
    });
  }

  /** The first and last line of the rows in view, widened by a screen above and below. */
  function linesNearView(): [number, number] {
    const lastDocLine = doc.lineCount - 1;
    const { rows, lines } = rowIndex.current;
    const scroller = scrollerRef.current;
    if (!scroller || rows.length === 0) return [0, lastDocLine];
    const view = scroller.getBoundingClientRect();
    const top = view.top - view.height;
    const bottom = view.bottom + view.height;
    // Rows go down the page in order: the first whose bottom is below `top`, the last whose top is above `bottom`.
    let lo = 0;
    let hi = rows.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid]!.getBoundingClientRect().bottom < top) lo = mid + 1;
      else hi = mid;
    }
    const first = lo;
    hi = rows.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (rows[mid]!.getBoundingClientRect().top > bottom) hi = mid - 1;
      else lo = mid;
    }
    const next = lines[lo + 1];
    return [lines[first] ?? 0, Math.min(lastDocLine, next === undefined ? lastDocLine : next - 1)];
  }
  useLayoutEffect(() => () => findFrame.current?.(), []);

  useLayoutEffect(() => {
    if (props.autoFocus) inputRef.current?.focus({ preventScroll: true });
  }, []);

  function lineEl(line: number): HTMLElement | null {
    return rowIndex.current.byLine[line] ?? null;
  }

  function caretBoxAt(offset: number) {
    const p = doc.getPosition(Math.min(offset, doc.length));
    const el = lineEl(p.line);
    if (!el) return null;
    return caretBox(el, p.column);
  }

  function centreInView(box: { top: number; height: number }): void {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const r = scroller.getBoundingClientRect();
    scroller.scrollTop += box.top - (r.top + r.height / 3);
  }

  function scrollIntoView(box: { top: number; height: number }): void {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const r = scroller.getBoundingClientRect();
    const margin = 24;
    if (box.top < r.top + margin) scroller.scrollTop -= r.top + margin - box.top;
    else if (box.top + box.height > r.bottom - margin)
      scroller.scrollTop += box.top + box.height - (r.bottom - margin);
  }

  // ----- Selection helpers -----

  /** Step `offset` out of a concealed marker on its line, toward `dir` (concealed runs are atomic). */
  function snap(offset: number, dir: 1 | -1): number {
    const live = state.document;
    const p = live.getPosition(offset);
    return live.getLineStart(p.line) + snapOutOfConcealed(drawnSegments(p.line), p.column, dir);
  }

  /**
   * How `line` is drawn now: its runs, hidden or shown. It reads the editor's state, not this render's copy,
   * since a key can arrive before the last one's render.
   */
  function drawnSegments(line: number) {
    const live = state.document;
    const start = live.getLineStart(line);
    const tokens = state.model.lineTokensRelative(line);
    return renderLine(
      live.getLineText(line),
      tokens,
      lineReveal(tokens, start, live.getLineEnd(line), state.selection.peek(), state.shownPicture.peek()),
      state.mode.peek(),
      blockAtLine(state.blocks, line)?.kind ?? null,
    ).segments;
  }

  /**
   * Backspace (`dir` -1) or Delete next to Markdown that Rich view hides (PRD §10.1): true when it was handled
   * here, false to delete as usual from where the caret now is.
   */
  function deleteHidden(dir: 1 | -1, run: UndoRun | undefined): boolean {
    const live = state.document;
    const now = state.selection.peek();
    if (state.mode.peek() !== 'live' || !isCollapsed(now)) return false;
    const p = live.getPosition(now.caret);
    const start = live.getLineStart(p.line);
    const d = richDelete(live.getLineText(p.line), drawnSegments(p.line), p.column, dir);
    switch (d.kind) {
      case 'none':
        return false;
      case 'stop':
        return true;
      case 'remove':
        state.apply(
          {
            start: start + d.from,
            length: d.to - d.from,
            text: '',
            anchor: start + d.from,
            caret: start + d.from,
          },
          undefined,
          run,
        );
        return true;
      case 'skip':
        state.select(start + d.to);
        return false;
    }
  }

  function moveTo(offset: number, extend: boolean, keepGoal = false): void {
    if (!keepGoal) goalX.current = null;
    revealCaret.current = true;
    const clamped = Math.max(0, Math.min(doc.length, offset));
    state.select(extend ? sel.anchor : clamped, clamped);
  }

  /** The drawn note, as `caretMotion` reads it. */
  const caretLayout: CaretLayout = {
    rowEdge: (offset, dir) => visualRowEdge(offset, dir),
    drawnBelow: (offset, from) => {
      const here = caretBoxAt(from);
      const there = caretBoxAt(offset);
      return !!here && !!there && there.top > here.top + here.height / 2;
    },
    snap: (offset, dir) => snap(offset, dir),
    nextCaret: (offset) => state.buffer.nextCaret(offset),
    previousCaret: (offset) => state.buffer.previousCaret(offset),
  };

  function horizontal(dir: 1 | -1, extend: boolean, unit: CaretUnit): void {
    moveTo(caretMotion(doc, mode, sel, dir, extend, unit, caretLayout), extend);
  }

  /**
   * Page Up and Page Down: scroll a screen and move the caret by the same height, keeping its column. Past
   * the first or last row it goes to the start or end of the note.
   */
  function page(dir: 1 | -1, extend: boolean): void {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    const box = caretBoxAt(sel.caret);
    if (!scroller || !content || !box) return;
    const origin = content.getBoundingClientRect();
    goalX.current ??= box.left - origin.left;
    const step = scroller.clientHeight;
    const y = box.top + box.height / 2 - origin.top + dir * step;
    scroller.scrollTop += dir * step;
    if (y < 0 || y > origin.height) {
      moveTo(dir > 0 ? doc.length : sel.caret >= itemTextStart(0) ? itemTextStart(0) : 0, extend, true);
      return;
    }
    const now = content.getBoundingClientRect();
    const hit = hitTest(content, now.left + goalX.current, now.top + y, rowIndex.current.rows);
    if (!hit) return;
    const start = doc.getLineStart(hit.line);
    const offset = start + Math.min(hit.col, lineContentEnd(doc, hit.line) - start);
    moveTo(Math.max(offset, itemTextStart(hit.line)), extend, true);
  }

  /** Where a list item's text starts on `line` in Rich view; the line start in the views that show markers. */
  function itemTextStart(line: number): number {
    return textStartIn(doc, mode, line);
  }

  function vertical(dir: 1 | -1, extend: boolean): void {
    const content = contentRef.current;
    if (!content) return;
    const from = doc.getPosition(sel.caret).line;
    if (sel.caret < itemTextStart(from)) {
      // In a task's revealed `- [ ]`: the line is laid out wider than it will be once the caret leaves the
      // marker. Step to the text first and measure the move once the marker has turned back into a checkbox.
      moveTo(itemTextStart(from), extend, true);
      nextFrame(() => verticalRef.current(dir, extend));
      return;
    }
    const box = caretBoxAt(sel.caret);
    const caretLine = doc.getPosition(sel.caret).line;
    const current = lineEl(caretLine);
    if (!box || !current) return;
    const origin = content.getBoundingClientRect();
    goalX.current ??= box.left - origin.left;

    const cr = current.getBoundingClientRect();
    // A wrapped line has more rows: step one line-height within it before leaving it. A tall picture's row
    // isn't wrapped text: a step that lands on the same spot leaves the line instead.
    const lh = parseFloat(getComputedStyle(current).lineHeight) || box.height;
    const mid = box.top + box.height / 2;
    const within = dir > 0 ? mid + lh < cr.bottom : mid - lh > cr.top;
    if (within && landAt(mid + dir * lh, extend)) return;
    const lines = rowIndex.current.rows;
    let i = (rowIndex.current.rowOfLine[caretLine] ?? lines.indexOf(current)) + dir;
    while (i >= 0 && i < lines.length && lines[i]!.getBoundingClientRect().height === 0) i += dir;
    const targetEl = lines[i];
    if (!targetEl) {
      // ↑ on the first row stops at the start of its text (a task's checkbox stays a checkbox).
      moveTo(dir > 0 ? doc.length : sel.caret >= itemTextStart(0) ? itemTextStart(0) : 0, extend);
      return;
    }
    targetEl.scrollIntoView({ block: 'nearest' });
    const tr = targetEl.getBoundingClientRect();
    landAt(dir > 0 ? tr.top + Math.min(tr.height / 2, 6) : tr.bottom - Math.min(tr.height / 2, 6), extend);
  }

  /** Move the caret to the goal column at viewport `y`. False, moving nothing, when that is where it is. */
  function landAt(y: number, extend: boolean): boolean {
    const content = contentRef.current;
    if (!content || goalX.current === null) return false;
    const now = content.getBoundingClientRect();
    const hit = hitTest(content, now.left + goalX.current, y, rowIndex.current.rows);
    if (!hit) return false;
    const offset =
      doc.getLineStart(hit.line) +
      Math.min(hit.col, lineContentEnd(doc, hit.line) - doc.getLineStart(hit.line));
    // Stepping onto a list item at its left edge lands where its text starts, after the bullet or checkbox,
    // not before it (which would reveal a task's `- [ ]` and type in front of the marker).
    const target = Math.max(offset, itemTextStart(hit.line));
    if (target === sel.caret) return false;
    moveTo(target, extend, true);
    return true;
  }

  verticalRef.current = vertical;

  function insertText(text: string): void {
    goalX.current = null;
    revealCaret.current = true;
    const doc = state.document;
    let sel = state.selection.peek();
    if (state.mode.peek() === 'live' && isCollapsed(sel)) {
      const p = doc.getPosition(sel.caret);
      const col = typingColumn(doc.getLineText(p.line), drawnSegments(p.line), p.column);
      if (col !== p.column) {
        state.select(doc.getLineStart(p.line) + col);
        sel = state.selection.peek();
      }
    }
    if ([...text].length === 1) {
      const edit =
        typeCharEdit(doc, sel, text) ??
        (text === ' ' && state.mode.peek() !== 'raw' && state.contextAt(sel.caret) === 'text'
          ? orderedMarkerSpaceEdit(doc, sel)
          : null);
      if (edit) {
        state.applyTyping(edit);
        return;
      }
    }
    state.insert(text);
  }

  // ----- Keyboard -----

  const afterEscape = useRef(false);

  // The caret's line for screen readers, announced once the caret settles on another line (not on every
  // keystroke within it, and not for each line an arrow key passes while held).
  const caretLine = doc.getPosition(Math.min(sel.caret, doc.length)).line;
  const spokenLine = useSettled(caretLine, state, settleMs);
  const announcement = useMemo(
    () => (spokenLine < doc.lineCount ? lineAnnouncement(lineTextOf(cache, spokenLine), spokenLine) : ''),
    // Only a new line is announced; edits within it are not.
    [spokenLine, state],
  );

  function onKeyDown(e: KeyboardEvent): void {
    if (composing.current || e.isComposing || e.keyCode === 229) return;
    // Escape, then Tab or Shift+Tab: the browser moves the focus out of the note (PRD §10.1).
    const leaving = leavesEditor(e, afterEscape.current);
    afterEscape.current = e.key === 'Escape';
    if (leaving) return;
    // Bound commands first (⌘B, ⌥↑, …): one catalog serves these keys and the Command Menu.
    const command = catalog.forEvent(e, false);
    if (command) {
      revealCaret.current = true;
      catalog.run(command.id);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const action = keyAction(e, isMac);
    if (!action) return;
    const shift = e.shiftKey;
    // A run of Backspace or Delete, or a key held down, undoes as one step (PRD §10.1).
    const run = undoRunFor(action, e.key, e.repeat);
    switch (action.kind) {
      case 'move':
        if (action.unit === 'doc')
          moveTo(action.dir > 0 ? doc.length : lineStartFor(doc, mode, 0, sel.caret), shift);
        else horizontal(action.dir, shift, action.unit);
        break;
      case 'vertical':
        vertical(action.dir, shift);
        break;
      case 'page':
        page(action.dir, shift);
        break;
      case 'deleteBack':
        edited();
        if (action.unit !== 'line' && deleteHidden(-1, run)) break;
        state.deleteBackward(
          action.unit,
          run,
          isCollapsed(sel) && action.unit === 'line' ? lineDeleteFrom() : null,
        );
        break;
      case 'deleteForward':
        edited();
        if (action.unit !== 'line' && deleteHidden(1, run)) break;
        state.deleteForward(action.unit, run);
        break;
      case 'cut':
        // Shift+Delete off macOS (PRD §10.1): a real cut, so the editor's cut handler writes the clipboard
        // before it deletes, as the Cut command does. With nothing selected it is Delete.
        if (isCollapsed(sel)) {
          edited();
          state.deleteForward('char', run);
        } else document.execCommand('cut');
        break;
      case 'enter':
        edited();
        state.enter(action.soft, run);
        break;
      case 'tab':
        edited();
        state.indent(action.outdent, run);
        break;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  /** A key is about to edit the note: the caret's goal column goes, and the caret is kept in view. */
  function edited(): void {
    goalX.current = null;
    revealCaret.current = true;
  }

  /** ⌘⌫: where deleting to the line start stops (the visual row's start, a list item's text), or null. */
  function lineDeleteFrom(): number | null {
    const line = doc.getPosition(sel.caret).line;
    const rowStart = visualRowEdge(sel.caret, -1) ?? doc.getLineStart(line);
    return lineDeleteStart(sel.caret, rowStart, itemTextStart(line));
  }

  /**
   * The offset at the start (`dir` -1) or end (1) of the visual row the caret at `offset` is drawn on, read from
   * the rendered line; null when the line isn't drawn as text.
   */
  function visualRowEdge(offset: number, dir: 1 | -1): number | null {
    const content = contentRef.current;
    const p = doc.getPosition(offset);
    const el = lineEl(p.line);
    const box = caretBoxAt(offset);
    if (!content || !el || !box) return null;
    const r = el.getBoundingClientRect();
    const hit = hitTest(
      content,
      dir < 0 ? r.left : r.right - 1,
      box.top + box.height / 2,
      rowIndex.current.rows,
    );
    if (!hit || hit.line !== p.line) return null;
    const start = doc.getLineStart(p.line);
    const col = Math.min(hit.col, lineContentEnd(doc, p.line) - start);
    return start + (dir > 0 ? pastClosingMarkers(p.line, col) : col);
  }

  /**
   * Rich view draws a row's end before the hidden markers that close it (`**`, a link's `](url)`): the row's end
   * is past them, so text typed there is plain (PRD §10.2). A table's pipe stays ahead, keeping the caret in
   * its cell.
   */
  function pastClosingMarkers(line: number, col: number): number {
    if (state.mode.peek() !== 'live') return col;
    const text = doc.getLineText(line);
    const segments = drawnSegments(line);
    let at = col;
    for (
      let s = segments.find((x) => x.from === at);
      s && s.concealed && !s.deco && !(s.to === s.from + 1 && text[s.from] === '|');
      s = segments.find((x) => x.from === at)
    )
      at = s.to;
    return at;
  }

  // ----- Text input, IME and clipboard -----

  /**
   * Take what the input gained since it was mirrored. The input keeps it: the next render checks it against the
   * note and mirrors afresh only if they differ. `typed` applies text typed at the caret.
   */
  function takeInput(ta: HTMLTextAreaElement, typed: (text: string) => void): void {
    const edit = readInput(mirrorRef.current, ta.value, doc, sel);
    mirrorRef.current = { kind: 'context', text: ta.value };
    if (!edit) return;
    goalX.current = null;
    revealCaret.current = true;
    if (edit.kind === 'type') typed(edit.text);
    else {
      // The OS replaced the letter before the caret (a press-and-hold accent): one edit, its own undo step.
      const caret = edit.start + edit.text.length;
      state.apply({ start: edit.start, length: edit.length, text: edit.text, anchor: caret, caret });
    }
  }

  /**
   * The browser keeps one undo history for the whole page, holding what was typed into the hidden input. Its own
   * undo (⌘Z in a dialog's box with nothing left to undo, say) would take that typing back out of the input and
   * move the keyboard behind the dialog. The note has its own history, run by the Undo and Redo commands.
   */
  function onBeforeInput(e: InputEvent): void {
    if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') e.preventDefault();
  }

  function onInput(e: Event): void {
    const ta = e.currentTarget as HTMLTextAreaElement;
    if (composing.current) {
      showComposition(ta);
      return;
    }
    takeInput(ta, (text) => insertText(withLineEnding(doc, text)));
  }

  /**
   * A composition (macOS dictation, an input method, a dead key) writes into the note as it goes, as typing
   * does (PRD §10.1): each change replaces what it wrote before, and the whole composition is one undo step.
   */
  function onCompositionStart(e: CompositionEvent): void {
    composing.current = true;
    // The composition takes the selection's place.
    if (!isCollapsed(sel)) state.deleteSelection();
    const at = compositionStart(mirrorRef.current, state.document, state.selection.peek().caret);
    composed.current = { ...at, started: false };
    // Nothing yet: the input still holds what it mirrored until the first update.
    (e.currentTarget as HTMLTextAreaElement).style.textIndent = '';
  }

  function showComposition(ta: HTMLTextAreaElement): void {
    const c = composed.current;
    if (!c) return;
    const text = withLineEnding(state.document, composedText(ta.value, c.strip));
    // The input's own caret, where the OS puts its candidate window, sits on the note's caret.
    const width = textWidth(ta, ta.value);
    ta.style.textIndent = width ? `-${width}px` : '';
    if (text === c.text) return;
    // Something else changed the note under it (a reload): what's composed from here goes in at the caret.
    const at = state.document;
    const start =
      c.start + c.text.length <= at.length && at.getText(c.start, c.text.length) === c.text
        ? c.start
        : state.selection.peek().caret;
    const length = start === c.start ? c.text.length : 0;
    const caret = start + text.length;
    goalX.current = null;
    revealCaret.current = true;
    state.apply({ start, length, text, anchor: caret, caret }, undefined, {
      group: 'compose',
      join: c.started && start === c.start,
    });
    composed.current = { start, text, started: true, strip: c.strip };
  }

  function onCompositionEnd(e: CompositionEvent): void {
    const ta = e.currentTarget as HTMLTextAreaElement;
    showComposition(ta);
    composing.current = false;
    composed.current = null;
    ta.style.textIndent = '';
    mirrorRef.current = { kind: 'context', text: ta.value };
  }

  function onCopy(e: ClipboardEvent, cut: boolean): void {
    if (isCollapsed(sel)) return;
    e.preventDefault();
    const text = state.selectedText();
    e.clipboardData?.setData('text/plain', text);
    e.clipboardData?.setData('text/html', selectionHtml(text));
    if (props.onCopyPictures && showsPictures(text)) props.onCopyPictures(text);
    if (cut) {
      // As Delete does: one undo step, and numbered lists renumber when the cut joins lines.
      revealCaret.current = true;
      state.deleteSelection();
    }
  }

  function onPaste(e: ClipboardEvent): void {
    const pasted = e.clipboardData?.getData('text/plain');
    const pictures = pictureFiles(e.clipboardData);
    // A picture copied from a note comes with its Markdown: paste the link, not a second copy of the file.
    if (pictures.length > 0 && props.onPictures && !(pasted && showsPictures(pasted))) {
      e.preventDefault();
      insertPictures(pictures).catch(props.onError);
      return;
    }
    e.preventDefault();
    if (!pasted) return;
    revealCaret.current = true;
    state.paste(pasteText(doc, selectionStart(sel), pasted));
  }

  /**
   * Save `files` and put a picture line for each where the caret was when they were pasted or dropped, each on
   * a line of its own (PRD §10.6). The spot is taken now, so a selection made while they save isn't replaced.
   */
  async function insertPictures(files: readonly File[]): Promise<void> {
    const spot = state.pictureSpot();
    const links = await props.onPictures!(files);
    if (links.length === 0) return;
    revealCaret.current = true;
    state.insertPictureLines(spot, links);
  }

  function onDragOver(e: DragEvent): void {
    if (!props.onPictures || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }

  function onDrop(e: DragEvent): void {
    const pictures = pictureFiles(e.dataTransfer);
    if (!props.onPictures || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    if (pictures.length === 0) return;
    inputRef.current?.focus({ preventScroll: true });
    // The picture goes after the line it lands on, never splitting the line's text.
    const at = offsetAt(e.clientX, e.clientY);
    if (at !== null) {
      const end = lineContentEnd(doc, doc.getPosition(at).line);
      state.select(end, end);
    }
    insertPictures(pictures).catch(props.onError);
  }

  // ----- Mouse -----

  function onContextMenu(e: MouseEvent): void {
    if (!props.onContextMenu) return;
    e.preventDefault();
    inputRef.current?.focus({ preventScroll: true });
    const picture = pictureAt(e.target as HTMLElement);
    if (picture) {
      props.onContextMenu({ x: e.clientX, y: e.clientY, picture });
      return;
    }
    // Like a text field: a right-click inside the selection keeps it, anywhere else moves the caret there.
    const offset = offsetAt(e.clientX, e.clientY);
    const from = selectionStart(sel);
    const to = Math.max(sel.anchor, sel.caret);
    if (offset !== null && (isCollapsed(sel) || offset < from || offset > to)) state.select(offset, offset);
    props.onContextMenu({ x: e.clientX, y: e.clientY });
  }

  /**
   * Dragging back to the left of a list item's bullet or checkbox: the selection takes in the whole item, as
   * it does on the lines it passed over, instead of stopping where the item's text starts.
   */
  function itemStartLeftOf(offset: number, x: number): number {
    const line = doc.getPosition(offset).line;
    if (mode !== 'live' || offset !== itemTextStart(line)) return offset;
    const body = lineEl(line)?.querySelector(':scope > .pn-li-body');
    return body && x < body.getBoundingClientRect().left ? doc.getLineStart(line) : offset;
  }

  /** The picture whose drawing `target` is in: the whole `![alt](url)` it was drawn from. */
  function pictureAt(target: HTMLElement): PictureAt | undefined {
    const img = target.closest<HTMLElement>('.pn-image');
    const lineAttr = img?.closest('[data-line]')?.getAttribute('data-line');
    if (!img || lineAttr == null) return undefined;
    const line = Number(lineAttr);
    const at = doc.getLineStart(line) + Number(img.dataset.from);
    return pictureCovering(state.model.lineTokens(line), at, doc) ?? undefined;
  }

  function offsetAt(x: number, y: number, dir: 1 | -1 = 1): number | null {
    const content = contentRef.current;
    if (!content) return null;
    const hit = hitTest(content, x, y, rowIndex.current.rows);
    if (!hit) return null;
    const start = doc.getLineStart(hit.line);
    const col = Math.min(hit.col, lineContentEnd(doc, hit.line) - start);
    return snap(start + graphemeColumn(lineTextOf(cache, hit.line), col, dir), dir);
  }

  function openHref(url: string): void {
    if (isOpenableLink(url)) (props.openLink ?? defaultOpen)(url);
    else props.onFollowLink?.(url);
  }

  function linkMenu(link: LinkAt): LinkMenuItem[] {
    const items: LinkMenuItem[] = [{ label: 'Open Link', run: () => openHref(link.url) }];
    const ask = props.onAskLink;
    const focus = () => inputRef.current?.focus({ preventScroll: true });
    if (!link.wiki && ask)
      items.push({
        label: 'Edit Link…',
        run: () => void askAndWriteLink(state, ask, link).then(focus, props.onError),
      });
    items.push({
      label: 'Remove Link',
      run: () => {
        replaceLink(state, link, link.wiki ? link.text : linkMarkdown(link.text, ''));
        focus();
      },
    });
    return items;
  }

  function onMouseDown(e: MouseEvent): void {
    afterEscape.current = false;
    if (e.button !== 0) return;
    // Control-click is macOS's right-click: onContextMenu handles it.
    if (isMac && e.ctrlKey && props.onContextMenu) {
      e.preventDefault();
      return;
    }
    const target = e.target as HTMLElement;
    // A video's own controls (play, the scrubber, volume) take the click.
    if (target.closest('.pn-video')) return;
    e.preventDefault();
    inputRef.current?.focus({ preventScroll: true });

    const box = target.closest<HTMLElement>('.pn-checkbox');
    if (box) {
      const lineAttr = box.closest('[data-line]')?.getAttribute('data-line');
      if (lineAttr != null) {
        const line = Number(lineAttr);
        const p = parseLinePrefix(doc.getLineText(line));
        if (p.hasTask) {
          const e = setTaskStateEdit(doc, sel, line, toggledTaskState(p.task));
          state.apply(props.sortTasks ? withTaskSort(doc, e) : e);
        }
      }
      return;
    }
    const picture = props.onOpenPicture && !e.shiftKey ? pictureAt(target) : undefined;
    if (picture) {
      props.onOpenPicture!(picture);
      return;
    }
    const link = target.closest<HTMLElement>('[data-href]');
    if (link && (isMac ? e.metaKey : e.ctrlKey)) {
      openHref(link.getAttribute('data-href') ?? '');
      return;
    }
    // Rich view hides a link's address: a click or tap on it offers to open or edit it (PRD §10.3).
    if (link && mode === 'live' && props.onLinkMenu && !e.shiftKey && e.detail === 1) {
      const offset = offsetAt(e.clientX, e.clientY);
      const found = offset === null ? null : linkCovering(state, offset);
      if (found) {
        state.select(offset!);
        props.onLinkMenu({ x: e.clientX, y: e.clientY }, linkMenu(found));
        return;
      }
    }

    const offset = offsetAt(e.clientX, e.clientY);
    if (offset === null) return;
    goalX.current = null;
    let anchor = e.shiftKey ? sel.anchor : offset;
    let caret = offset;
    if (e.detail === 2) {
      const w = wordRangeAt(doc, offset);
      anchor = w.start;
      caret = w.end;
    } else if (e.detail >= 3) {
      const line = doc.getPosition(offset).line;
      anchor = doc.getLineStart(line);
      caret = line + 1 < doc.lineCount ? doc.getLineStart(line + 1) : doc.length;
    }
    state.select(anchor, caret);
    if (e.detail >= 2) return;

    const fixedAnchor = anchor;
    const onMove = (m: MouseEvent): void => {
      if (!primaryHeld(m)) {
        onUp();
        return;
      }
      let to = offsetAt(m.clientX, m.clientY, m.clientX > e.clientX ? 1 : -1);
      if (to !== null && to < fixedAnchor) to = itemStartLeftOf(to, m.clientX);
      if (to !== null) {
        revealCaret.current = true;
        state.select(fixedAnchor, to);
      }
    };
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    // Switching apps mid-drag can swallow the release; a later move with no button down, or the window
    // losing focus, ends the drag so the selection doesn't follow the pointer.
    window.addEventListener('blur', onUp);
  }

  const empty = doc.length === 0;
  return (
    <div class={`pn-editor pn-mode-${mode}`} style={props.zoom ? { '--pn-z': props.zoom } : undefined}>
      <div
        class="pn-scroller"
        ref={scrollerRef}
        onMouseDown={onMouseDown}
        onContextMenu={onContextMenu}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onScroll={onScrollerScroll}
      >
        <div class="pn-content" ref={contentRef} data-placeholder={empty ? props.placeholder : undefined}>
          {rows}
          <div class="pn-find-layer" ref={findRef} aria-hidden="true" />
          <div class="pn-selection-layer" ref={selectionRef} aria-hidden="true" />
          <div class="pn-picture-tint-layer" ref={pictureTintRef} aria-hidden="true" />
          <div class="pn-caret pn-blink" ref={caretRef} aria-hidden="true" />
          <div aria-live="polite" style={visuallyHidden}>
            {announcement}
          </div>
          <textarea
            ref={inputRef}
            class="pn-input"
            aria-label="Markdown editor"
            aria-multiline="true"
            autocapitalize="off"
            // Spelled so that Preact sets the attribute: WebKit's `autocorrect` property is true or false, and "off" is true.
            autoCorrect="off"
            autocomplete="off"
            spellcheck={false}
            onKeyDown={onKeyDown}
            onBeforeInput={onBeforeInput}
            onInput={onInput}
            onCompositionStart={onCompositionStart}
            onCompositionEnd={onCompositionEnd}
            onCopy={(e) => onCopy(e, false)}
            onCut={(e) => onCopy(e, true)}
            onPaste={onPaste}
          />
        </div>
      </div>
    </div>
  );
}
