import type { Block, Token } from '@puffinote/markdown';
import type { TextDocument } from '@puffinote/text';
import { ListDepthTracker } from './lineRender.ts';

/** One row the editor draws: a source line. */
export interface Row {
  readonly line: number;
  /** The multi-line block the line is in, if any. */
  readonly block: Block | null;
  /** That block's offsets, `[start, end]`; null outside a block. */
  readonly range: { readonly start: number; readonly end: number } | null;
  /** How deep the line's list item sits (0 for a line that isn't one). */
  readonly listDepth: number;
}

/**
 * The rows the editor draws for a note, one per line, in order. `lineText` and `tokensOf` give a line's text and
 * line-relative tokens, so the caller can serve them from its caches.
 */
export function buildRows(
  doc: TextDocument,
  blocks: readonly Block[],
  lineText: (line: number) => string,
  tokensOf: (line: number) => readonly Token[],
): Row[] {
  const rows: Row[] = [];
  const depths = new ListDepthTracker();
  let bi = 0;
  let range: { start: number; end: number } | null = null;
  let rangeOf: Block | null = null;
  for (let i = 0; i < doc.lineCount; i++) {
    while (bi < blocks.length && blocks[bi]!.endLine < i) bi++;
    const block = bi < blocks.length && blocks[bi]!.startLine <= i ? blocks[bi]! : null;
    if (block && block !== rangeOf) {
      rangeOf = block;
      range = { start: doc.getLineStart(block.startLine), end: doc.getLineEnd(block.endLine) };
    }
    const listDepth = depths.next(lineText(i), tokensOf(i), block?.kind ?? null);
    rows.push({ line: i, block, range: block ? range : null, listDepth });
  }
  return rows;
}

/**
 * The code a fenced block's Copy button copies, for the block's first code line: the lines between its fences
 * (to the end of the note when it has no closing fence). Undefined on every other line and for an empty block.
 */
export function codeToCopy(
  block: Block | null,
  line: number,
  text: (line: number) => string,
  tokens: (line: number) => readonly Token[],
): string | undefined {
  if (block?.kind !== 'fencedCode' || line !== block.startLine + 1) return undefined;
  const closed = block.endLine > block.startLine && tokens(block.endLine)[0]?.type === 'codeFence';
  const last = closed ? block.endLine - 1 : block.endLine;
  if (last < line) return undefined;
  const lines: string[] = [];
  for (let n = line; n <= last; n++) lines.push(text(n));
  return lines.join('\n');
}
