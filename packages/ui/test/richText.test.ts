import { blockAtLine, blocksOf, MarkdownModel } from '@puffinote/markdown';
import { caretAt, TextDocument } from '@puffinote/text';
import { describe, expect, it } from 'vitest';
import { tableCells } from '../src/editor/LineView.tsx';
import { linkAt, linkMarkdown } from '../src/editor/links.ts';
import { renderLine, typingColumn } from '../src/editor/lineRender.ts';
import { lineReveal } from '../src/editor/reveal.ts';
import { richDelete } from '../src/editor/richDelete.ts';

/** Line 0 of `md` as Rich view draws it with the caret at `col`. */
function drawn(md: string, col: number) {
  const doc = TextDocument.fromString(md);
  const model = MarkdownModel.build(doc);
  const tokens = model.lineTokensRelative(0);
  const reveal = lineReveal(tokens, 0, doc.getLineEnd(0), caretAt(col));
  const block = blockAtLine(blocksOf(model), 0)?.kind ?? null;
  return {
    text: doc.getLineText(0),
    tokens,
    segments: renderLine(doc.getLineText(0), tokens, reveal, 'live', block).segments,
  };
}

/** What Backspace (-1) or Delete (1) does at `col` on line 0 of `md` in Rich view. */
function del(md: string, col: number, dir: 1 | -1) {
  const d = drawn(md, col);
  return richDelete(d.text, d.segments, col, dir);
}

describe('Backspace and Delete next to hidden Markdown (PRD §10.1)', () => {
  it('deletes as usual where nothing is hidden', () => {
    expect(del('plain text', 3, -1)).toEqual({ kind: 'none' });
    expect(del('a **bold** b', 1, -1)).toEqual({ kind: 'none' });
  });

  it('steps over a closing or opening marker to delete the character beside it', () => {
    expect(del('a **bold** b', 10, -1)).toEqual({ kind: 'skip', to: 8 });
    expect(del('a **bold** b', 2, 1)).toEqual({ kind: 'skip', to: 4 });
    expect(del('see [home](https://x.com)', 25, -1)).toEqual({ kind: 'skip', to: 9 });
  });

  it('takes the markers with the last character of a node', () => {
    expect(del('a **b** c', 7, -1)).toEqual({ kind: 'remove', from: 2, to: 7 });
    expect(del('a **b** c', 2, 1)).toEqual({ kind: 'remove', from: 2, to: 7 });
    expect(del('[a](u) x', 6, -1)).toEqual({ kind: 'remove', from: 0, to: 6 });
  });

  it('turns a heading or quote back into a paragraph at the start of its text', () => {
    expect(del('## Title', 3, -1)).toEqual({ kind: 'remove', from: 0, to: 3 });
    expect(del('> quoted', 2, -1)).toEqual({ kind: 'remove', from: 0, to: 2 });
  });

  it('leaves list markers and pictures to their own rules', () => {
    expect(del('- item', 2, -1)).toEqual({ kind: 'none' });
    expect(del('- [ ] task', 6, -1)).toEqual({ kind: 'none' });
    expect(del('a ![x](p.png)', 13, -1)).toEqual({ kind: 'none' });
  });

  it('never merges table cells', () => {
    expect(del('| a | b |\n| - | - |', 5, -1)).toEqual({ kind: 'stop' });
    expect(del('| a | b |\n| - | - |', 4, 1)).toEqual({ kind: 'stop' });
  });

  it('treats the spaces padding a cell as its edge', () => {
    // At the cell's start, behind its padding: Backspace stops.
    expect(del('| a | b |\n| - | - |', 2, -1)).toEqual({ kind: 'stop' });
    // After the text, before the padding: Delete stops; Backspace deletes the text.
    expect(del('| a | b |\n| - | - |', 3, 1)).toEqual({ kind: 'stop' });
    expect(del('| a | b |\n| - | - |', 3, -1)).toEqual({ kind: 'none' });
    // Between the padding and the pipe: Backspace steps back to the text, Delete forward from the start.
    expect(del('| ab |\n| - |', 5, -1)).toEqual({ kind: 'skip', to: 4 });
    expect(del('| ab |\n| - |', 1, 1)).toEqual({ kind: 'skip', to: 2 });
    // An empty cell: both keys stop.
    expect(del('|   | b |\n| - | - |', 2, -1)).toEqual({ kind: 'stop' });
    expect(del('|   | b |\n| - | - |', 2, 1)).toEqual({ kind: 'stop' });
  });
});

describe('typing in front of a hidden line prefix (PRD §10.2)', () => {
  const at = (md: string, col: number) => {
    const d = drawn(md, col);
    return typingColumn(d.text, d.segments, col);
  };
  it('types after the prefix, so the Markdown stays whole', () => {
    expect(at('# Welcome', 0)).toBe(2);
    expect(at('> quote', 0)).toBe(2);
    expect(at('- [ ] task', 0)).toBe(6);
    expect(at('| a | b |\n| - | - |', 0)).toBe(1);
  });
  it('leaves other columns alone', () => {
    expect(at('# Welcome', 4)).toBe(4);
    expect(at('**bold** text', 0)).toBe(0);
    expect(at('plain', 0)).toBe(0);
  });
});

describe('table cells in Rich view (PRD §10.2)', () => {
  const cells = (md: string) => {
    const d = drawn(md, 0);
    return tableCells(d.text, d.segments).map((c) =>
      c.segments
        .filter((s) => !s.concealed)
        .map((s) => d.text.slice(s.from, s.to))
        .join(''),
    );
  };

  it('splits a row at its hidden pipes, without the empty edges', () => {
    expect(cells('| a | **b** |\n| - | - |')).toEqual([' a ', ' b ']);
    expect(cells('a | b\n- | -')).toEqual(['a ', ' b']);
  });

  it('keeps an empty cell in the middle', () => {
    expect(cells('| a || c |\n| - | - | - |')).toEqual([' a ', '', ' c ']);
  });
});

describe('links (PRD §10.3)', () => {
  const at = (md: string, col: number) => {
    const doc = TextDocument.fromString(md);
    return linkAt(MarkdownModel.build(doc).lineTokensRelative(0), md, col);
  };

  it('finds the whole link under a column, with its text and address', () => {
    expect(at('see [home](https://x.com) end', 6)).toEqual({
      start: 4,
      end: 25,
      text: 'home',
      url: 'https://x.com',
      wiki: false,
    });
    expect(at('see [home](https://x.com) end', 2)).toBeNull();
    expect(at('go https://x.com now', 5)).toMatchObject({ start: 3, end: 16, url: 'https://x.com' });
    expect(at('a [[Other note]] b', 4)).toMatchObject({ url: '[[Other note]]', wiki: true });
  });

  it('writes a link back as Markdown that reads as written', () => {
    expect(linkMarkdown('home', 'https://x.com')).toBe('[home](https://x.com)');
    expect(linkMarkdown('home', '')).toBe('home');
    expect(linkMarkdown('', 'https://x.com')).toBe('https://x.com');
    expect(linkMarkdown('', 'mailto:a@b.c')).toBe('<mailto:a@b.c>');
    expect(linkMarkdown('a [b]', 'my notes.md')).toBe('[a \\[b\\]](<my notes.md>)');
  });
});
