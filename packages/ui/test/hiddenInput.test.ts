import { TextDocument } from '@puffinote/text';
import { describe, expect, it } from 'vitest';
import { EditorState } from '../src/editor/editorState.ts';
import {
  composedText,
  compositionStart,
  emptyMirror,
  keepsInput,
  MAX_KEPT,
  mirrorFor,
  readInput,
  type InputMirror,
} from '../src/editor/hiddenInput.ts';
import { isVideoPath } from '../src/platform/paths.ts';

/**
 * The hidden textarea as the browser and the OS see it, wired as the editor wires it: after each change the
 * editor reads it (`readInput`) and applies the edit; then it keeps the input's text if that still matches the
 * note (`keepsInput`), or mirrors the new selection (`mirrorFor`). `writes` counts the editor's writes to it.
 */
class Surface {
  readonly state: EditorState;
  value = '';
  selStart = 0;
  selEnd = 0;
  composing = false;
  private mirror: InputMirror = emptyMirror;
  writes = 0;

  constructor(text: string, caret = text.length) {
    this.state = new EditorState(text);
    this.state.select(caret);
    this.sync();
  }

  /** The editor's render: mirror the selection or the letter before the caret. */
  private sync(): void {
    const sel = this.state.selection.peek();
    this.mirror = keepsInput(this.value, this.state.document, sel)
      ? { kind: 'context', text: this.value }
      : mirrorFor(this.state.document, sel, 2000);
    if (this.value !== this.mirror.text) {
      this.value = this.mirror.text;
      this.writes++;
    }
    this.selStart = this.mirror.kind === 'selection' ? 0 : this.value.length;
    this.selEnd = this.value.length;
  }

  /** The editor's `input` / `compositionend` handler. */
  private take(): void {
    const edit = readInput(this.mirror, this.value, this.state.document, this.state.selection.peek());
    this.mirror = { kind: 'context', text: this.value };
    if (edit?.kind === 'type') this.state.insert(edit.text);
    else if (edit) {
      const caret = edit.start + edit.text.length;
      this.state.apply({ start: edit.start, length: edit.length, text: edit.text, anchor: caret, caret });
    }
    this.sync();
  }

  /** What a textarea does for insertText: replace its selection (or the OS's range) with `text`. */
  private put(text: string, from = this.selStart, to = this.selEnd): void {
    this.value = this.value.slice(0, from) + text + this.value.slice(to);
    this.selStart = this.selEnd = from + text.length;
  }

  /** A key that types `text`. */
  type(text: string): void {
    this.put(text);
    if (!this.composing) this.take();
  }

  /** The OS replaces `[from, to)` of the input with `text` (Safari's press-and-hold commit). */
  replaceRange(from: number, to: number, text: string): void {
    this.put(text, from, to);
    this.take();
  }

  /** An input method opens a composition over `[from, to)` of the input (its caret by default). */
  compositionStart(from = this.selStart, to = this.selEnd): void {
    this.composing = true;
    this.compFrom = from;
    this.compTo = to;
  }
  private compFrom = 0;
  private compTo = 0;

  /** The composition shows `text` (marked text, still open). */
  compositionUpdate(text: string): void {
    this.value = this.value.slice(0, this.compFrom) + text + this.value.slice(this.compTo);
    this.compTo = this.compFrom + text.length;
    this.selStart = this.selEnd = this.compTo;
  }

  /** The composition commits `text`; the editor reads the input on `compositionend`. */
  compositionEnd(text: string): void {
    this.compositionUpdate(text);
    this.composing = false;
    this.take();
  }

  get text(): string {
    return this.state.text;
  }
}

describe('the hidden input', () => {
  it('mirrors the letter before an empty selection, and nothing after punctuation or at a line start', () => {
    const doc = TextDocument.fromString('café x-\n- a');
    expect(mirrorFor(doc, { anchor: 5, caret: 5 }, 10)).toEqual({ kind: 'context', text: 'é' });
    expect(mirrorFor(doc, { anchor: 3, caret: 3 }, 10)).toEqual({ kind: 'context', text: 'f' });
    expect(mirrorFor(doc, { anchor: 6, caret: 6 }, 10)).toEqual(emptyMirror); // after a space
    expect(mirrorFor(doc, { anchor: 8, caret: 8 }, 10)).toEqual(emptyMirror); // after '-'
    expect(mirrorFor(doc, { anchor: 9, caret: 9 }, 10)).toEqual(emptyMirror); // line start
    expect(mirrorFor(doc, { anchor: 0, caret: 0 }, 10)).toEqual(emptyMirror);
    expect(mirrorFor(doc, { anchor: 0, caret: 3 }, 10)).toEqual({ kind: 'selection', text: 'caf' });
    expect(mirrorFor(doc, { anchor: 0, caret: 3 }, 2)).toEqual({ kind: 'selection', text: ' ' });
    const jp = TextDocument.fromString('日本');
    expect(mirrorFor(jp, { anchor: 2, caret: 2 }, 10)).toEqual({ kind: 'context', text: '本' });
  });

  it('types ordinary keys at the caret', () => {
    const s = new Surface('');
    for (const c of 'Hi there') s.type(c);
    expect(s.text).toBe('Hi there');
  });

  it('keeps what was typed in the input, so typing never writes to it (iOS drops keys around a write)', () => {
    const s = new Surface('Note.', 5);
    for (const c of ' Typed on iOS, fast') s.type(c);
    expect(s.text).toBe('Note. Typed on iOS, fast');
    expect(s.value).toBe(' Typed on iOS, fast');
    expect(s.writes).toBe(0);
  });

  it('mirrors afresh after a dash, past the length limit, and when the caret moves', () => {
    const doc = TextDocument.fromString('ab -\ncd');
    expect(keepsInput(' -', doc, { anchor: 4, caret: 4 })).toBe(false); // smart dashes never see two
    expect(keepsInput('ab', doc, { anchor: 2, caret: 2 })).toBe(true);
    expect(keepsInput('ab', doc, { anchor: 1, caret: 2 })).toBe(false); // a selection
    expect(keepsInput('ab', doc, { anchor: 3, caret: 3 })).toBe(false); // the caret moved
    expect(keepsInput('b\ncd', doc, { anchor: 7, caret: 7 })).toBe(false); // across a line
    const long = 'x'.repeat(MAX_KEPT + 1);
    expect(keepsInput(long, TextDocument.fromString(long), { anchor: long.length, caret: long.length })).toBe(
      false,
    );
    const s = new Surface('');
    for (const c of 'a--b') s.type(c);
    expect(s.text).toBe('a--b');
    expect(s.value).toBe('b');
  });

  it('replaces the held letter with the accent chosen from the press-and-hold menu (OS range insert)', () => {
    const s = new Surface('caf');
    s.type('e'); // the key goes down: an e is typed
    expect(s.value).toBe('fe'); // kept, so the OS can address the letter before the caret
    s.replaceRange(1, 2, 'é'); // the accent menu: insertText "é" over the letter before the caret
    expect(s.text).toBe('café');
    expect(s.state.selection.peek()).toEqual({ anchor: 4, caret: 4 });
    s.type('s');
    expect(s.text).toBe('cafés');
    s.state.undo();
    s.state.undo();
    expect(s.text).toBe('cafe');
  });

  it('replaces the held letter when the browser marks it as a composition first (Chrome, Firefox)', () => {
    const s = new Surface('na');
    s.type('i');
    s.compositionStart(s.value.length - 1, s.value.length); // the held i becomes marked text
    s.compositionUpdate('i');
    s.compositionEnd('ï');
    expect(s.text).toBe('naï');
    s.type('v');
    expect(s.text).toBe('naïv');
  });

  it('keeps an ordinary IME composition after a letter (Japanese, Chinese)', () => {
    const s = new Surface('ab');
    s.compositionStart();
    s.compositionUpdate('に');
    s.compositionUpdate('にほ');
    s.compositionUpdate('日本');
    expect(s.text).toBe('ab'); // nothing reaches the note while composing
    s.compositionEnd('日本');
    expect(s.text).toBe('ab日本');
    s.compositionStart();
    s.compositionUpdate('ご');
    s.compositionEnd('語');
    expect(s.text).toBe('ab日本語');
  });

  it('keeps dead keys (⌥E then e) inserting after the letter before the caret', () => {
    const s = new Surface('cr');
    s.compositionStart();
    s.compositionUpdate('´');
    s.compositionEnd('é');
    s.type('m');
    s.type('e');
    expect(s.text).toBe('créme');
  });

  it('types over a selection, composition included', () => {
    const s = new Surface('one two');
    s.state.select(4, 7);
    s['sync']();
    s.type('2');
    expect(s.text).toBe('one 2');
    s.state.select(0, 3);
    s['sync']();
    s.compositionStart();
    s.compositionEnd('一');
    expect(s.text).toBe('一 2');
  });

  it('never deletes from an input event, and types instead of replacing when the note moved on', () => {
    const doc = TextDocument.fromString('cafe');
    const sel = { anchor: 4, caret: 4 };
    const mirror: InputMirror = { kind: 'context', text: 'e' };
    expect(readInput(mirror, '', doc, sel)).toBeNull();
    expect(readInput(mirror, 'e', doc, sel)).toBeNull();
    expect(readInput(mirror, 'es', doc, sel)).toEqual({ kind: 'type', text: 's' });
    expect(readInput(mirror, 'é', doc, sel)).toEqual({ kind: 'replace', start: 3, length: 1, text: 'é' });
    // A decomposed accent adds a combining mark after the letter.
    expect(readInput(mirror, 'é', doc, sel)).toEqual({ kind: 'type', text: '́' });
    // The note no longer has the mirrored letter before the caret (changed under the input): type, don't replace.
    expect(readInput(mirror, 'é', TextDocument.fromString('cafx'), sel)).toEqual({ kind: 'type', text: 'é' });
    expect(readInput(mirror, 'é', doc, { anchor: 0, caret: 4 })).toEqual({ kind: 'type', text: 'é' });
  });
});

describe('compositions write into the note as they go', () => {
  it('starts at the mirrored letter, so an input method that rewrites it rewrites it in the note', () => {
    const doc = TextDocument.fromString('café e');
    const at = compositionStart({ kind: 'context', text: 'e' }, doc, 6);
    expect(at).toEqual({ start: 5, text: 'e', strip: '' });
    // Hold e, choose é: the composition's value is the new letter, written over the old one.
    expect(composedText('é', at.strip)).toBe('é');
    // Dictation after the letter: the letter stays and the words follow it.
    expect(composedText('e hello', at.strip)).toBe('e hello');
  });

  it('leaves out a mirrored letter the note no longer has, and starts at the caret otherwise', () => {
    const doc = TextDocument.fromString('ab');
    const gone = compositionStart({ kind: 'context', text: 'x' }, doc, 2);
    expect(gone).toEqual({ start: 2, text: '', strip: 'x' });
    expect(composedText('x hello', gone.strip)).toBe(' hello');
    expect(compositionStart(emptyMirror, doc, 0)).toEqual({ start: 0, text: '', strip: '' });
    expect(compositionStart({ kind: 'selection', text: 'ab' }, doc, 0)).toEqual({
      start: 0,
      text: '',
      strip: '',
    });
  });

  it('replaces what dictation wrote each time it changes, and undoes as one step', () => {
    const state = new EditorState('Note: ');
    state.select(6);
    // As the editor applies each update of a composition (MarkdownEditor's showComposition).
    let written = '';
    const show = (text: string, first: boolean) => {
      const caret = 6 + text.length;
      state.apply({ start: 6, length: written.length, text, anchor: caret, caret }, undefined, {
        group: 'compose',
        join: !first,
      });
      written = text;
    };
    show('hello', true);
    show('hello were', false);
    show('hello world', false);
    expect(state.text).toBe('Note: hello world');
    expect(state.selection.value.caret).toBe(17);
    state.undo();
    expect(state.text).toBe('Note: ');
  });

  it('knows a video by its extension', () => {
    expect(isVideoPath('clips/a.MP4')).toBe(true);
    expect(isVideoPath('a.webm?t=3')).toBe(true);
    expect(isVideoPath('a.gif')).toBe(false);
  });
});
