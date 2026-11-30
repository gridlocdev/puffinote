import { describe, expect, it } from 'vitest';
import { FileHistory, type FileStep } from '../src/notebook/fileHistory.ts';
import { Notebook } from '../src/notebook/notebook.ts';
import { memoryPrefs } from '../src/notebook/settings.ts';
import { MemoryStore } from '../src/platform/memoryStore.ts';
import { ShellModel } from '../src/shell/shellModel.ts';

/** A step that logs what ran, failing where `fails` says. */
function step(log: string[], name: string, fails: { undo?: boolean; redo?: boolean } = {}): FileStep {
  return {
    label: name,
    undo: async () => (log.push(`undo ${name}`), !fails.undo),
    redo: async () => (log.push(`redo ${name}`), !fails.redo),
  };
}

const text = async (store: MemoryStore, path: string) =>
  new TextDecoder().decode((await store.read(path)).bytes);

async function open(files: Record<string, string>, native = false) {
  const store = new MemoryStore('N', files);
  if (native)
    Object.defineProperty(store, 'capabilities', { value: { ...store.capabilities, systemTrash: true } });
  const nb = await Notebook.open(store, { prefs: memoryPrefs({ autoSave: false }) });
  const names = () => [...(store as unknown as { files: Map<string, unknown> }).files.keys()].sort();
  return { store, nb, names };
}

describe('FileHistory', () => {
  it('undoes last first, redoes in order, and a new step clears Redo', async () => {
    const log: string[] = [];
    const h = new FileHistory();
    const [a, b, c] = [step(log, 'a'), step(log, 'b'), step(log, 'c')];
    h.record(a);
    h.record(b);
    expect(h.undoable.value).toBe(b);
    expect((await h.undo())?.step).toBe(b);
    expect((await h.undo())?.step).toBe(a);
    expect(await h.undo()).toBeNull();
    expect(h.redoable.value).toBe(a);
    expect((await h.redo())?.step).toBe(a);
    h.record(c);
    expect(h.redoable.value).toBeNull();
    expect(log).toEqual(['undo b', 'undo a', 'redo a']);
  });

  it('drops a step that couldn’t be undone', async () => {
    const h = new FileHistory();
    const bad = step([], 'bad', { undo: true });
    h.record(bad);
    expect(await h.undo()).toEqual({ step: bad, ok: false });
    expect(h.undoable.value).toBeNull();
    expect(h.redoable.value).toBeNull();
  });

  it('records nothing while it undoes, and keeps a group as one step', async () => {
    const log: string[] = [];
    const h = new FileHistory();
    const inner = step(log, 'inner');
    h.record({ label: 'outer', undo: async () => (h.record(inner), true), redo: async () => true });
    await h.undo();
    expect(h.undoable.value).toBeNull();
    await h.group('both', async () => {
      h.record(step(log, 'x'));
      h.record(step(log, 'y'));
    });
    expect(h.undoable.value?.label).toBe('both');
    await h.undo();
    expect(log).toEqual(['undo y', 'undo x']);
  });

  it('undoes a step deeper in the list (the status bar’s Undo), once', async () => {
    const log: string[] = [];
    const h = new FileHistory();
    const [a, b] = [step(log, 'a'), step(log, 'b')];
    h.record(a);
    h.record(b);
    expect(await h.undoStep(a)).toBe(true);
    expect(await h.undoStep(a)).toBe(false);
    expect(h.undoable.value).toBe(b);
    expect(log).toEqual(['undo a']);
  });

  it('keeps the last 100 steps', async () => {
    const h = new FileHistory();
    for (let i = 0; i < 105; i++) h.record(step([], String(i)));
    let n = 0;
    while (await h.undo()) n++;
    expect(n).toBe(100);
  });
});

describe('Undo for file actions (PRD §6.1)', () => {
  it('takes back a rename and a move, and does them again', async () => {
    const { nb, names } = await open({ 'a.md': 'x', 'f/keep.md': '' });
    await nb.rename('a.md', 'b.md');
    await nb.move('b.md', 'f');
    expect(names()).toEqual(['f/b.md', 'f/keep.md']);
    expect(await nb.undoFiles()).toBe(true);
    expect(nb.notice.value?.text).toBe('Undid the move of “b.md”.');
    expect(await nb.undoFiles()).toBe(true);
    expect(names()).toEqual(['a.md', 'f/keep.md']);
    expect(await nb.undoFiles(true)).toBe(true);
    expect(nb.notice.value?.text).toBe('Redid the rename of “a.md”.');
    expect(names()).toEqual(['b.md', 'f/keep.md']);
  });

  it('can’t take back a rename once the old name is taken again', async () => {
    const { store, nb, names } = await open({ 'a.md': 'x' });
    await nb.rename('a.md', 'b.md');
    await store.write('a.md', new Uint8Array(), { create: true });
    await nb.reloadTree();
    expect(await nb.undoFiles()).toBe(false);
    expect(nb.notice.value?.kind).toBe('error');
    expect(names()).toEqual(['a.md', 'b.md']);
  });

  it('takes back a new note and a new folder, and brings them back', async () => {
    const { nb, names } = await open({});
    await nb.createFolder('', 'f');
    await nb.createNote('f', 'n');
    expect(await nb.undoFiles()).toBe(true);
    expect(nb.notice.value?.text).toBe('Undid the new note “n.md”.');
    expect(nb.tabs.value).toHaveLength(0);
    expect(nb.tree.value.children.map((c) => c.name)).toEqual(['f']);
    expect(await nb.undoFiles()).toBe(true);
    expect(nb.tree.value.children).toEqual([]);
    expect(await nb.undoFiles(true)).toBe(true);
    expect(await nb.undoFiles(true)).toBe(true);
    expect(names().filter((p) => !p.startsWith('.puffinote'))).toEqual(['f/n.md']);
  });

  it('brings deleted items back from the notebook’s Trash, and deletes them again', async () => {
    const { store, nb } = await open({ 'a.md': 'A', 'b.md': 'B' });
    await nb.removeAll(['a.md', 'b.md']);
    expect(nb.notice.value?.text).toBe('Moved 2 items to the notebook’s Trash.');
    expect(await nb.undoFiles()).toBe(true);
    expect(await text(store, 'a.md')).toBe('A');
    expect(await text(store, 'b.md')).toBe('B');
    expect(await nb.trash.items()).toEqual([]);
    expect(await nb.undoFiles(true)).toBe(true);
    expect(await nb.trash.items()).toHaveLength(2);
    await expect(store.read('a.md')).rejects.toThrow();
  });

  it('brings a desktop delete back from the copy it kept, and offers Undo in the status bar', async () => {
    const { store, nb } = await open({ 'd/a.md': 'A', 'd/e/b.png': 'B' }, true);
    expect(nb.canUndoDelete(['d'])).toBe(true);
    await nb.remove('d');
    await expect(store.read('d/a.md')).rejects.toThrow();
    expect(nb.notice.value?.text).toBe('Moved “d” to the Trash.');
    expect(nb.notice.value?.action?.label).toBe('Undo');
    nb.notice.value!.action!.run();
    await expect
      .poll(() =>
        store.read('d/e/b.png').then(
          () => true,
          () => false,
        ),
      )
      .toBe(true);
    expect(await text(store, 'd/a.md')).toBe('A');
    expect(nb.selected.value).toBe('d');
  });

  it('says first when a desktop delete is too big to keep for Undo', async () => {
    const { nb } = await open({ 'a.md': 'A' }, true);
    nb.stats.value = new Map([['a.md', { size: 300 * 1024 * 1024, modified: 0, created: 0 }]]);
    expect(nb.canUndoDelete(['a.md'])).toBe(false);
  });

  it('takes back a merge, putting each item back in the folder it came from', async () => {
    const { nb, names } = await open({ 'x/f/a.md': '', 'x/f/s/b.md': '', 'f/a.md': '', 'f/s/c.md': '' });
    expect(await nb.merge('x/f', '')).not.toBeNull();
    expect(names()).toEqual(['f/a 2.md', 'f/a.md', 'f/s/b.md', 'f/s/c.md']);
    expect(await nb.undoFiles()).toBe(true);
    expect(names()).toEqual(['f/a.md', 'f/s/c.md', 'x/f/a.md', 'x/f/s/b.md']);
    expect(await nb.undoFiles(true)).toBe(true);
    expect(names()).toEqual(['f/a 2.md', 'f/a.md', 'f/s/b.md', 'f/s/c.md']);
  });

  it('takes back an import and a restore from the Trash', async () => {
    const { nb, names } = await open({ 'old.md': '' });
    const file = (path: string) => ({ path, read: async () => new TextEncoder().encode(path) });
    await nb.transfer.importFiles('', [file('i.md'), file('t/j.md')]);
    expect(names()).toEqual(['i.md', 'old.md', 't/j.md']);
    expect(await nb.undoFiles()).toBe(true);
    expect(nb.notice.value?.text).toBe('Undid the import of 2 items.');
    expect(names().filter((p) => !p.startsWith('.puffinote'))).toEqual(['old.md']);

    await nb.remove('old.md');
    await nb.restoreFromTrash((await nb.trash.items()).filter((i) => i.path === 'old.md'));
    expect(nb.history.undoable.value?.label).toBe('the restore of “old.md”');
    expect(await nb.undoFiles()).toBe(true);
    expect(names().filter((p) => !p.startsWith('.puffinote'))).toEqual([]);
  });

  it('moves several items as one step', async () => {
    const { nb, names } = await open({ 'a.md': '', 'b.md': '', 'f/k.md': '' });
    const m = new ShellModel();
    m.session.set(nb);
    await m.moveAllTo(['a.md', 'b.md'], 'f');
    expect(names()).toEqual(['f/a.md', 'f/b.md', 'f/k.md']);
    expect(nb.history.undoable.value?.label).toBe('the move of 2 items');
    expect(await nb.undoFiles()).toBe(true);
    expect(names()).toEqual(['a.md', 'b.md', 'f/k.md']);
    m.session.set(null);
  });

  it('Undo takes back a file action when no note is in front, the note’s text otherwise', async () => {
    const { nb, names } = await open({ 'a.md': '' });
    const m = new ShellModel();
    m.session.set(nb);
    await nb.rename('a.md', 'b.md');
    expect(m.menuCatalog.get('edit.undo')?.enabled?.()).toBe(true);
    await m.menuCatalog.run('edit.undo');
    await expect.poll(names).toEqual(['a.md']);
    const tab = (await nb.openFile('a.md'))!;
    tab.state!.insert('x');
    await nb.rename('a.md', 'c.md');
    await m.menuCatalog.run('edit.undo');
    expect(tab.state!.text).toBe('');
    expect(names()).toEqual(['c.md']);
    m.session.set(null);
  });
});
