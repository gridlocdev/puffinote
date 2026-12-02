import type { Segment } from './lineRender.ts';

/**
 * What Backspace (`dir` -1) or Delete (1) does next to Markdown that Rich view hides (PRD §10.1, §10.2):
 * - `none`: nothing hidden in the way; delete as usual.
 * - `stop`: a table cell's edge (its hidden pipe and the spaces padding the cell); the key does nothing, so
 *   cells never merge.
 * - `remove`: take out the hidden run `[from, to)`: a heading's `#` or a quote's `>` at the text's start, a rule,
 *   or a whole `**x**` when its one character goes.
 * - `skip`: step over hidden markers to column `to`, then delete as usual, so Backspace after **bold** deletes
 *   the `d`, not a `*`.
 * Columns are line-relative.
 */
export type RichDelete =
  | { readonly kind: 'none' }
  | { readonly kind: 'stop' }
  | { readonly kind: 'remove'; readonly from: number; readonly to: number }
  | { readonly kind: 'skip'; readonly to: number };

const none: RichDelete = { kind: 'none' };
const prefixClasses = ['pn-mk-headingMarker', 'pn-mk-blockquoteMarker'];

export function richDelete(text: string, segments: readonly Segment[], col: number, dir: 1 | -1): RichDelete {
  const hidden = segments.filter((s) => s.concealed);
  const pipe = (at: number) =>
    hidden.some((s) => !s.deco && s.from === at && s.to === at + 1 && text[at] === '|');
  // The spaces that pad a table cell's text don't show: at the cell's edge the key stops, and at its text's end
  // or start it steps over them to the text.
  let left = col;
  let right = col;
  while (left > 0 && text[left - 1] === ' ') left--;
  while (right < text.length && text[right] === ' ') right++;
  const afterPipe = left > 0 && pipe(left - 1);
  const beforePipe = pipe(right);
  if (afterPipe || beforePipe) {
    if (dir < 0 && afterPipe) return { kind: 'stop' };
    if (dir > 0 && beforePipe) return { kind: 'stop' };
    if (dir < 0 && left < col) return { kind: 'skip', to: left };
    if (dir > 0 && right > col) return { kind: 'skip', to: right };
  }
  const touching = (at: number) => hidden.find((s) => (dir < 0 ? s.to === at && s.from < at : s.from === at));
  const first = touching(col);
  if (!first) return none;
  const kind = first.deco?.kind;
  // Pictures, bullets, numbers and checkboxes have their own rules (a picture goes whole; an item's marker goes).
  if (kind === 'image' || kind === 'bullet' || kind === 'number' || kind === 'checkbox' || kind === 'indent')
    return none;
  if (!first.deco && first.to === first.from + 1 && text[first.from] === '|') return { kind: 'stop' };
  if (kind === 'rule' || prefixClasses.some((c) => first.className.includes(c)))
    return dir < 0 ? { kind: 'remove', from: first.from, to: col } : none;

  // Inline markers: step over every hidden run in a row.
  let at = col;
  for (let s = touching(at); s && !s.deco; s = touching(at)) at = dir < 0 ? s.from : s.to;
  // The one character left between this marker and its partner: deleting it takes the markers too.
  const graphemes = (a: number, b: number) => [...text.slice(a, b)].length;
  if (dir < 0) {
    const open = [...hidden].reverse().find((s) => s.to <= at && !s.deco);
    if (open && graphemes(open.to, at) === 1)
      return { kind: 'remove', from: outerStart(hidden, open), to: col };
  } else {
    const close = hidden.find((s) => s.from >= at && !s.deco);
    if (close && graphemes(at, close.from) === 1)
      return { kind: 'remove', from: col, to: outerEnd(hidden, close) };
  }
  return { kind: 'skip', to: at };
}

/** The start of the run of hidden segments that ends with `s`. */
function outerStart(hidden: readonly Segment[], s: Segment): number {
  let from = s.from;
  for (
    let p = hidden.find((h) => h.to === from && !h.deco);
    p;
    p = hidden.find((h) => h.to === from && !h.deco)
  )
    from = p.from;
  return from;
}

/** The end of the run of hidden segments that starts with `s`. */
function outerEnd(hidden: readonly Segment[], s: Segment): number {
  let to = s.to;
  for (
    let n = hidden.find((h) => h.from === to && !h.deco);
    n;
    n = hidden.find((h) => h.from === to && !h.deco)
  )
    to = n.to;
  return to;
}
