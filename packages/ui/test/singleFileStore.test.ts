import { describe, expect, it } from 'vitest';
import { Notebook } from '../src/notebook/notebook.ts';
import { memoryPrefs } from '../src/notebook/settings.ts';
import { allFiles } from '../src/notebook/tree.ts';
import { MemoryStore } from '../src/platform/memoryStore.ts';
import { SingleFileStore } from '../src/platform/singleFileStore.ts';
import { ShellModel } from '../src/shell/shellModel.ts';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const encode = (s: string) => new TextEncoder().encode(s);

function folder() {
  return new MemoryStore('Documents', {
    'Note.md': '# Note\n![p](pics/p.png)\n',
    'Other.md': 'other\n',
    'pics/p.png': 'png',
  });
}

describe('SingleFileStore', () => {
  it('shows only its file, saves it, and reads the pictures beside it', async () => {
    const inner = folder();
    const store = new SingleFileStore(inner, 'Note.md');
    expect((await store.list('')).map((e) => e.name)).toEqual(['Note.md']);
    await expect(store.list('pics')).rejects.toThrow();
    expect(text((await store.read('pics/p.png')).bytes)).toBe('png');
    await store.write('Note.md', encode('changed\n'));
    expect(text((await inner.read('Note.md')).bytes)).toBe('changed\n');
  });

  it('keeps Puffinote’s own state in memory and refuses every other change', async () => {
    const inner = folder();
    const store = new SingleFileStore(inner, 'Note.md');
    await store.write('.puffinote/session.json', encode('{}'));
    expect(text((await store.read('.puffinote/session.json')).bytes)).toBe('{}');
    await expect(inner.read('.puffinote/session.json')).rejects.toThrow();
    await expect(store.write('Other.md', encode('x'))).rejects.toThrow('This window edits only “Note.md”.');
    await expect(store.write('pics/new.png', encode('x'))).rejects.toThrow('edits only');
    await expect(store.mkdir('New')).rejects.toThrow('edits only');
    await expect(store.move('Note.md', 'Renamed.md')).rejects.toThrow('edits only');
    await expect(store.remove('Note.md')).rejects.toThrow('edits only');
    expect((await inner.list('')).map((e) => e.name).sort()).toEqual(['Note.md', 'Other.md', 'pics']);
  });

  it('reports outside changes to its file only', async () => {
    const inner = folder();
    const store = new SingleFileStore(inner, 'Note.md');
    const seen: string[][] = [];
    const stop = store.watch((paths) => seen.push([...paths]));
    inner.touch('Other.md', 'x');
    inner.touch('Note.md', 'y');
    stop();
    expect(seen).toEqual([['Note.md']]);
  });

  it('opens as a notebook of one note', async () => {
    const nb = await Notebook.open(new SingleFileStore(folder(), 'Note.md'), { prefs: memoryPrefs() });
    expect(allFiles(nb.tree.value).map((f) => f.path)).toEqual(['Note.md']);
    expect(nb.name).toBe('Documents');
    nb.dispose();
  });
});

describe('ShellModel in a single-file window', () => {
  it('hides the notebook commands and makes Close Tab close the window', () => {
    const m = new ShellModel({ singleFile: true });
    for (const id of [
      'shell.newNote',
      'shell.quickOpen',
      'shell.moveTo',
      'view.toggleSidebar',
      'view.sidebar.files',
    ])
      expect(m.menuCatalog.get(id)?.hidden, id).toBe(true);
    expect(m.menuCatalog.get('shell.save')?.hidden).toBeFalsy();
    expect(m.menuCatalog.get('view.sidebar.settings')?.hidden).toBeFalsy();
    expect(m.menuCatalog.get('shell.closeTab')?.title).toBe('Close Window');
    const notebook = new ShellModel();
    expect(notebook.menuCatalog.get('shell.newNote')?.hidden).toBeFalsy();
    expect(notebook.menuCatalog.get('shell.closeTab')?.title).toBe('Close Tab');
  });
});
