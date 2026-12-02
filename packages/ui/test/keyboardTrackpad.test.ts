import { describe, expect, it } from 'vitest';
import { KEYBOARD_TRACKPAD_EVENT, clampToBox } from '../src/editor/keyboardTrackpad.ts';
import { readFileSync } from 'node:fs';

describe('the keyboard trackpad (PRD §6.5)', () => {
  it('keeps a point that runs past the note inside it', () => {
    const box = { left: 100, top: 50, right: 500, bottom: 400 };
    expect(clampToBox({ x: 1087, y: -51 }, box)).toEqual({ x: 499, y: 51 });
    expect(clampToBox({ x: 200, y: 300 }, box)).toEqual({ x: 200, y: 300 });
  });

  it('is the event the iOS app sends, for both phases', () => {
    const swift = readFileSync(
      new URL('../../../apps/ios/ios/App/App/MainViewController.swift', import.meta.url),
      'utf8',
    );
    expect(swift).toContain(`new CustomEvent('${KEYBOARD_TRACKPAD_EVENT}'`);
    for (const phase of ['caret', 'extend']) expect(swift).toContain(`"${phase}"`);
  });
});
