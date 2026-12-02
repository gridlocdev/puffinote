import { parseLinePrefix } from '@puffinote/markdown';
import { memo } from 'preact/compat';
import { useRef, useState } from 'preact/hooks';
import { after, type Cancel } from '../schedule.ts';
import { isVideoPath } from '../platform/paths.ts';
import copyIcon from '../icons/copy.svg?raw';
import { lineViewPropsEqual, type LineViewProps } from './lineProps.ts';
import { bulletShape, checkboxLabel, renderLine, type Segment } from './lineRender.ts';
import type { ViewMode } from './reveal.ts';

/** One source line. Memoized by `lineViewPropsEqual`: a line redraws only when what it draws changes. */
export const LineView = memo(function LineView(p: LineViewProps) {
  const r = renderLine(p.text, p.tokens, p.reveal, p.mode, p.block, p.listDepth);
  const view = (s: Segment) => <SegmentView key={s.from} s={s} text={p.text} resolveImage={p.resolveImage} />;
  const hang = hangingPrefix(p.text, r.segments, p.mode);
  const className = hang > 0 ? `${r.className} pn-hang` : r.className;
  return (
    <div
      class={p.copyCode === undefined ? className : `${className} pn-code-first`}
      data-line={p.index}
      data-length={r.length}
      style={r.collapsed ? { display: 'none' } : undefined}
    >
      {r.className.includes('pn-tablecells') ? (
        tableCells(p.text, r.segments).map((cell) => (
          <span key={cell.from} class="pn-cell">
            {cell.segments.map(view)}
          </span>
        ))
      ) : hang > 0 ? (
        <>
          {r.segments.slice(0, hang).map(view)}
          {/* The item's text, in a column of its own so wrapped rows line up with it (PRD §10.2). */}
          <span class="pn-li-body">{r.segments.slice(hang).map(view)}</span>
        </>
      ) : (
        r.segments.map(view)
      )}
      {p.copyCode !== undefined && <CopyCodeButton code={p.copyCode} />}
    </div>
  );
}, lineViewPropsEqual);

/**
 * The Copy button at the top right of a fenced code block (PRD §10.2): copies the code between the fences. It
 * keeps the keyboard in the note (a mouse press doesn't move the caret or take focus) and isn't a Tab stop, as
 * the note is one.
 */
function CopyCodeButton({ code }: { readonly code: string }) {
  const [said, setSaid] = useState<'Copied' | 'Couldn’t copy' | null>(null);
  const clear = useRef<Cancel | null>(null);
  const copy = () => {
    const show = (what: typeof said) => {
      setSaid(what);
      clear.current?.();
      clear.current = after(1500, () => setSaid(null));
    };
    navigator.clipboard.writeText(code).then(
      () => show('Copied'),
      () => show('Couldn’t copy'),
    );
  };
  return (
    <button
      type="button"
      class="pn-code-copy"
      tabIndex={-1}
      title="Copy the code in this block to the clipboard"
      contentEditable={false}
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        e.stopPropagation();
        copy();
      }}
    >
      <span class="pn-code-copy-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: copyIcon }} />
      <span aria-live="polite">{said ?? 'Copy'}</span>
    </button>
  );
}

/**
 * A table row's segments split into its cells at the hidden pipes, for Rich view's grid (PRD §10.2). The empty
 * runs before a leading pipe and after a trailing one aren't cells.
 */
export function tableCells(
  text: string,
  segments: readonly Segment[],
): { readonly from: number; readonly segments: readonly Segment[] }[] {
  const cells: { from: number; segments: Segment[] }[] = [{ from: 0, segments: [] }];
  let pipes = 0;
  for (const s of segments) {
    if (s.concealed && !s.deco && s.to === s.from + 1 && text[s.from] === '|') {
      pipes++;
      cells.push({ from: s.to, segments: [] });
    } else cells[cells.length - 1]!.segments.push(s);
  }
  if (pipes > 0 && cells[0]!.segments.length === 0) cells.shift();
  if (pipes > 0 && cells.length > 1 && cells[cells.length - 1]!.segments.length === 0) cells.pop();
  return cells;
}

/**
 * How many leading segments are a list item's marker (indent, quote, bullet or number, checkbox), which get a
 * column of their own; 0 for a line that isn't a list item, in Raw text, or whose runs don't break where the
 * item's text starts. Shown or hidden, the marker keeps its column, so the text doesn't move under the caret.
 */
function hangingPrefix(text: string, segments: readonly Segment[], mode: ViewMode): number {
  if (mode === 'raw') return 0;
  const p = parseLinePrefix(text);
  if (!p.hasList) return 0;
  let n = 0;
  while (n < segments.length && segments[n]!.to <= p.length) n++;
  const clean = n > 0 && (n === segments.length || segments[n]!.from >= p.length);
  return clean ? n : 0;
}

/** The file a picture's link names: `name` in `[[name]]`, or the link itself. */
function embedName(url: string): string {
  return url.startsWith('[[') && url.endsWith(']]') ? url.slice(2, -2) : url;
}

function SegmentView({
  s,
  text,
  resolveImage,
}: {
  s: Segment;
  text: string;
  resolveImage: (url: string) => string;
}) {
  if (s.concealed) {
    const d = s.deco;
    if (!d) return null;
    const common = { 'data-from': s.from, 'data-to': s.to, 'data-deco': d.kind };
    switch (d.kind) {
      case 'checkbox':
        return (
          <span
            {...common}
            class={`pn-deco pn-checkbox pn-checkbox-${d.task}`}
            role="checkbox"
            aria-checked={d.task === 'done' ? 'true' : d.task === 'inProgress' ? 'mixed' : 'false'}
            aria-label={checkboxLabel(text, d.task ?? 'notStarted')}
          />
        );
      case 'indent':
        return (
          <span {...common} class="pn-deco pn-indent" style={{ width: `${(d.columns ?? 0) * 0.4}em` }} />
        );
      case 'image':
        // A video (`![](clip.mp4)`, `![[clip.mp4]]`) plays in place with the browser's own controls (PRD §10.6).
        if (isVideoPath(embedName(d.url ?? '')))
          return (
            <span {...common} class="pn-deco pn-image pn-video">
              <video
                src={resolveImage(d.url ?? '')}
                controls
                preload="metadata"
                playsInline
                draggable={false}
                style={d.width ? { width: `${d.width}px` } : undefined}
              />
            </span>
          );
        return (
          <span {...common} class="pn-deco pn-image">
            <img
              src={resolveImage(d.url ?? '')}
              alt=""
              draggable={false}
              style={d.width ? { width: `${d.width}px` } : undefined}
            />
          </span>
        );
      case 'rule':
        return <span {...common} class="pn-deco pn-rule" />;
      case 'bullet':
        return <span {...common} class={`pn-deco pn-deco-bullet pn-bullet-${bulletShape(d.text)}`} />;
      case 'number':
        return (
          <span {...common} class={`pn-deco pn-deco-${d.kind}`}>
            {d.text}
          </span>
        );
    }
  }
  return (
    <span
      data-from={s.from}
      data-to={s.to}
      class={s.className || undefined}
      title={s.href ?? undefined}
      data-href={s.href ?? undefined}
    >
      {text.slice(s.from, s.to)}
    </span>
  );
}
