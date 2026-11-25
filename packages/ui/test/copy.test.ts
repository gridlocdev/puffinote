import { describe, expect, it } from 'vitest';
import { onlyPicture, selectionHtml, showsPictures } from '../src/editor/copy.ts';

describe('formatted copy (PRD §10.1)', () => {
  it('renders the selection as formatted text', () => {
    expect(selectionHtml('a **b**\n\n- c')).toBe('<p>a <strong>b</strong></p>\n<ul>\n<li>c</li>\n</ul>\n');
  });

  it('knows when a selection shows a picture: a link or a wiki embed, not in code', () => {
    expect(showsPictures('x ![a](p.png) y')).toBe(true);
    expect(showsPictures('![[p.png]]')).toBe(true);
    expect(showsPictures('just text')).toBe(false);
    expect(showsPictures('`![a](p.png)`')).toBe(false);
    expect(showsPictures('[link](p.png)')).toBe(false);
  });

  it('knows when a selection is one picture and nothing else, to copy the picture itself', () => {
    expect(onlyPicture('![a](p.png)')).toBe('p.png');
    expect(onlyPicture('\n![a](<my p.png>)\n')).toBe('my p.png');
    expect(onlyPicture('![[p.png]]')).toBe('[[p.png]]');
    expect(onlyPicture('x ![a](p.png)')).toBeNull();
    expect(onlyPicture('![a](p.png)\n![b](q.png)')).toBeNull();
    expect(onlyPicture('![a](p.png')).toBeNull();
  });
});
