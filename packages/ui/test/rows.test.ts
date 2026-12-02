import { blocksOf, MarkdownModel } from '@puffinote/markdown';
import { TextDocument } from '@puffinote/text';
import { describe, expect, it } from 'vitest';
import { buildRows, codeToCopy } from '../src/editor/rows.ts';

function rows(md: string) {
  const doc = TextDocument.fromString(md);
  const model = MarkdownModel.build(doc);
  return buildRows(
    doc,
    blocksOf(model),
    (i) => doc.getLineText(i),
    (i) => model.lineTokensRelative(i),
  ).map((r) => `line ${r.line} ${r.block?.kind ?? '-'} ${r.listDepth}`);
}

describe('buildRows', () => {
  it('draws every line as a row of its own, a table’s included, and ends lists at a table', () => {
    expect(rows('- a\n  - b\n| h |\n| - |\n| 1 |\n- c')).toEqual([
      'line 0 - 0',
      'line 1 - 1',
      'line 2 table 0',
      'line 3 table 0',
      'line 4 table 0',
      'line 5 - 0',
    ]);
  });

  it('gives each line in a block the block’s whole range', () => {
    const doc = TextDocument.fromString('x\n```\ny\n```');
    const model = MarkdownModel.build(doc);
    const out = buildRows(
      doc,
      blocksOf(model),
      (i) => doc.getLineText(i),
      (i) => model.lineTokensRelative(i),
    );
    expect(out.map((r) => r.range)).toEqual([
      null,
      { start: 2, end: 11 },
      { start: 2, end: 11 },
      { start: 2, end: 11 },
    ]);
  });
});

describe('codeToCopy', () => {
  function copies(md: string): (string | undefined)[] {
    const doc = TextDocument.fromString(md);
    const model = MarkdownModel.build(doc);
    const blocks = blocksOf(model);
    return Array.from({ length: doc.lineCount }, (_, i) =>
      codeToCopy(
        blocks.find((b) => b.startLine <= i && i <= b.endLine) ?? null,
        i,
        (n) => doc.getLineText(n),
        (n) => model.lineTokensRelative(n),
      ),
    );
  }

  it('gives the lines between the fences, on the first code line only', () => {
    expect(copies('a\n```js\nconst x = 1;\n\nx++;\n```\nb')).toEqual([
      undefined,
      undefined,
      'const x = 1;\n\nx++;',
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('copies to the end of the note when the block has no closing fence', () => {
    expect(copies('```\none\ntwo')).toEqual([undefined, 'one\ntwo', undefined]);
  });

  it('gives nothing for an empty block', () => {
    expect(copies('```\n```\nafter')).toEqual([undefined, undefined, undefined]);
  });
});
