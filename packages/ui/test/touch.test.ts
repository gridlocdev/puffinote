import { describe, expect, it, vi } from 'vitest';
import { EditorState } from '../src/editor/editorState.ts';
import { markdownCommandSpecs } from '../src/editor/editorCommands.ts';
import { Notebook } from '../src/notebook/notebook.ts';
import { memoryPrefs } from '../src/notebook/settings.ts';
import { MemoryStore } from '../src/platform/memoryStore.ts';
import { BackStack, closeTopLayer } from '../src/shell/backStack.ts';
import { ShellModel } from '../src/shell/shellModel.ts';
import { frameOf, KEYBOARD_MIN_PX, movedPast, SLOP_PX } from '../src/shell/touch.ts';

describe('a finger on the screen (PRD §6.5)', () => {
  it('is a scroll, not a long press, once it moves the slop distance', () => {
    expect(movedPast(10, 10, 10 + SLOP_PX - 1, 10)).toBe(false);
    expect(movedPast(10, 10, 10, 10 + SLOP_PX)).toBe(true);
    expect(movedPast(10, 10, 17, 17)).toBe(false);
    expect(movedPast(10, 10, 18, 18)).toBe(true);
  });
});

describe('the frame the app fills', () => {
  it('is the window when there is no visual viewport', () => {
    expect(frameOf(800, null)).toEqual({ height: 800, top: 0, keyboard: false });
  });

  it('is the visual viewport, with the keyboard up only when it covers enough', () => {
    expect(frameOf(800, { height: 800 - KEYBOARD_MIN_PX + 1, pageTop: 0 }).keyboard).toBe(false);
    expect(frameOf(800, { height: 460, pageTop: 24 })).toEqual({ height: 460, top: 24, keyboard: true });
  });
});

describe('Back closes the top layer', () => {
  const harness = () => {
    const calls: string[] = [];
    const stack = new BackStack({ push: () => calls.push('push'), back: () => calls.push('back') }, () =>
      calls.push('closeTop'),
    );
    return { calls, stack };
  };

  it('holds one history entry per open layer, and Back closes the top one', () => {
    const { calls, stack } = harness();
    stack.layers(2);
    expect(calls).toEqual(['push', 'push']);
    stack.popped();
    expect(calls.at(-1)).toBe('closeTop');
    stack.layers(1); // the model closed the layer Back asked for
    expect(calls.filter((c) => c === 'back')).toEqual([]);
  });

  it('gives back the entry of a layer the app closed itself, and its popstate closes nothing', () => {
    const { calls, stack } = harness();
    stack.layers(1);
    stack.layers(0);
    expect(calls).toEqual(['push', 'back']);
    stack.popped();
    expect(calls).toEqual(['push', 'back']);
  });

  it('never goes back past the app when a layer opens before the last one’s entry is given back', () => {
    // A browser's history: back() lands later, as a popstate, and a push made before it lands is the entry it
    // takes away.
    let entries = 1;
    let pending = 0;
    const push = () => {
      if (pending > 0) throw new Error('pushed while a back is still to land');
      entries++;
    };
    const stack = new BackStack({ push, back: () => pending++ }, () => undefined);
    const land = () => {
      while (pending > 0) {
        pending--;
        entries--;
        stack.popped();
      }
    };
    stack.layers(1); // a menu
    stack.layers(0); // it closes, and runs Move To…
    stack.layers(1); // whose dialog opens at once
    land();
    expect(entries).toBe(2);
    stack.layers(0);
    land();
    expect(entries).toBe(1);
  });

  it('ignores Back with nothing open', () => {
    const { calls, stack } = harness();
    stack.popped();
    expect(calls).toEqual([]);
  });

  it('closes a dialog before it leaves a phone screen, then steps back one screen', async () => {
    const nb = await Notebook.open(new MemoryStore('N', { 'a.md': '' }), { prefs: memoryPrefs() });
    const m = new ShellModel();
    m.session.set(nb);
    m.phoneScreen.value = 'note';
    await nb.openFile('a.md');
    m.open({ kind: 'settings' });
    closeTopLayer(m);
    expect(m.overlay.value).toBeNull();
    expect(m.phoneView.value).toBe('note');
    closeTopLayer(m);
    expect(m.phoneView.value).toBe('notes');
    closeTopLayer(m);
    expect(m.phoneView.value).toBe('folders');
  });
});

describe('switching the view', () => {
  const run = (keepKeyboardDown: boolean | undefined) => {
    const state = new EditorState('# Hi');
    const focus = vi.fn();
    const specs = markdownCommandSpecs({
      state: () => state,
      focus,
      ...(keepKeyboardDown === undefined ? {} : { keepKeyboardDown: () => keepKeyboardDown }),
    });
    specs.find((s) => s.id === 'view.viewRaw')!.run();
    expect(state.mode.value).toBe('raw');
    return focus;
  };

  it('puts the keyboard back in the editor', () => {
    expect(run(undefined)).toHaveBeenCalledOnce();
  });

  it('leaves the keyboard down on a phone, where it would cover the note', () => {
    expect(run(true)).not.toHaveBeenCalled();
  });
});

describe('the Format sheet’s commands', () => {
  const setup = (text: string, caret: number) => {
    const state = new EditorState(text);
    state.select(caret, caret);
    const focus = vi.fn();
    const specs = markdownCommandSpecs({ state: () => state, focus, keepKeyboardDown: () => true });
    const run = (id: string) => specs.find((s) => s.id === id)!.run();
    const active = (id: string) => specs.find((s) => s.id === id)!.active!();
    return { state, focus, run, active };
  };

  it('marks Body on a line with no heading, and a heading on its line', () => {
    const { active, run } = setup('plain', 0);
    expect(active('format.paragraph')).toBe(true);
    run('format.h3');
    expect(active('format.h3')).toBe(true);
    expect(active('format.paragraph')).toBe(false);
  });

  it('indents and outdents a list item', () => {
    const { state, run } = setup('- a\n- b', 7);
    run('format.indent');
    expect(state.text).toBe('- a\n    - b');
    run('format.outdent');
    expect(state.text).toBe('- a\n- b');
  });

  it('inserts a table, and on a touch screen leaves the keyboard as it is', () => {
    const { state, focus, run } = setup('', 0);
    run('insert.table');
    expect(state.text).toBe('|  |  |\n| --- | --- |\n|  |  |');
    expect(focus).not.toHaveBeenCalled();
  });
});
