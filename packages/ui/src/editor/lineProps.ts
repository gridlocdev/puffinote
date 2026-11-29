import type { Token } from '@puffinote/markdown';
import type { BlockKind } from '@puffinote/markdown';
import { isPictureToken, type LineReveal, type ViewMode } from './reveal.ts';

export interface LineViewProps {
  /** The line number. Not compared: the surface renumbers shifted rows' `data-line` itself. */
  readonly index: number;
  readonly text: string;
  /** Line-relative (`MarkdownModel.lineTokensRelative`): a line an edit moved keeps the same array. */
  readonly tokens: readonly Token[];
  readonly reveal: LineReveal;
  readonly mode: ViewMode;
  readonly block: BlockKind | null;
  /** How deeply a list item is nested (0 at the top level), which picks how its number is drawn. */
  readonly listDepth: number;
  readonly resolveImage: (url: string) => string;
  /** On a fenced code block's first line: the block's code, which its Copy button copies. */
  readonly copyCode?: string;
}

/**
 * True when two props draw the same line. Tokens are line-relative, so the line's start and number don't
 * matter, and a line the edit didn't re-tokenize hands over the very same array. That is what lets a
 * keystroke near the top of a long note skip every line below it.
 */
export function lineViewPropsEqual(a: LineViewProps, b: LineViewProps): boolean {
  if (
    a.text !== b.text ||
    a.mode !== b.mode ||
    a.block !== b.block ||
    a.listDepth !== b.listDepth ||
    a.copyCode !== b.copyCode
  ) {
    return false;
  }
  if (!revealEqual(a.reveal, b.reveal)) return false;
  if (a.tokens !== b.tokens && !tokensEqual(a.tokens, b.tokens)) return false;
  return a.resolveImage === b.resolveImage || !b.tokens.some(isPictureToken);
}

function revealEqual(a: LineReveal, b: LineReveal): boolean {
  if (a === b) return true;
  if (
    a.lineActive !== b.lineActive ||
    a.prefixActive !== b.prefixActive ||
    a.blockRevealed !== b.blockRevealed
  )
    return false;
  if (a.nodes.size !== b.nodes.size) return false;
  for (const n of a.nodes) if (!b.nodes.has(n)) return false;
  return true;
}

function tokensEqual(a: readonly Token[], b: readonly Token[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.start !== y.start ||
      x.length !== y.length ||
      x.type !== y.type ||
      x.role !== y.role ||
      x.node !== y.node ||
      x.meta !== y.meta
    ) {
      return false;
    }
  }
  return true;
}
