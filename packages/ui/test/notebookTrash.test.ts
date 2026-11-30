import { describe, expect, it } from 'vitest';
import { canBringBack, NotebookTrash } from '../src/notebook/notebookTrash.ts';
import { MemoryStore } from '../src/platform/memoryStore.ts';

function setup(store: MemoryStore) {
  const said: string[] = [];
  const restored: string[][] = [];
  const trash = new NotebookTrash({
    store,
    closed: () => false,
    exclusive: (fn) => fn(),
    restored: async (paths) => void restored.push([...paths]),
    notify: (_kind, text) => said.push(text),
    report: (e) => said.push(String(e)),
  });
  return { trash, said, restored };
}

describe('NotebookTrash', () => {
  it('takes a file into the notebook’s Trash and puts it back', async () => {
    const store = new MemoryStore('N', { 'a.md': 'hi' });
    const { trash, said, restored } = setup(store);
    expect(trash.available).toBe(true);
    const gone = await trash.take('a.md', 'file', { left: Infinity });
    const item = gone.item!;
    expect(item).toMatchObject({ path: 'a.md', kind: 'file' });
    await expect(store.read('a.md')).rejects.toThrow();
    expect(await trash.items()).toEqual([item]);
    expect(await trash.restore([item])).toEqual(['a.md']);
    expect(restored).toEqual([['a.md']]);
    expect(said).toEqual(['Restored “a.md”.']);
    expect(await trash.items()).toEqual([]);
  });

  it('brings deleted items back, under a free name when the old one is taken', async () => {
    const store = new MemoryStore('N', { 'a.md': 'hi' });
    const { trash } = setup(store);
    const gone = await trash.take('a.md', 'file', { left: Infinity });
    await store.write('a.md', new TextEncoder().encode('new'), { create: true });
    expect(await trash.bringBack([gone])).toEqual(['a 2.md']);
    expect(new TextDecoder().decode((await store.read('a 2.md')).bytes)).toBe('hi');
  });

  it('empties the Trash for good', async () => {
    const store = new MemoryStore('N', { 'a.md': 'hi' });
    const { trash, said } = setup(store);
    await trash.take('a.md', 'file', { left: Infinity });
    expect(await trash.empty()).toBe(true);
    expect(await trash.items()).toEqual([]);
    expect(said).toEqual(['The notebook’s Trash is empty.']);
  });

  it('removes straight away where the system keeps the Trash, keeping a copy for Undo', async () => {
    const store = new MemoryStore('N', { 'd/a.md': 'hi', 'd/e/b.md': 'yo' });
    Object.defineProperty(store, 'capabilities', { value: { ...store.capabilities, systemTrash: true } });
    const { trash, said, restored } = setup(store);
    expect(trash.available).toBe(false);
    const gone = await trash.take('d', 'dir', { left: Infinity });
    expect(gone.item).toBeNull();
    expect(gone.copy).toMatchObject({ kind: 'dir', dirs: ['e'] });
    await expect(store.read('d/a.md')).rejects.toThrow();
    expect(await trash.items()).toEqual([]);
    expect(await trash.empty()).toBe(false);
    expect(await trash.bringBack([gone])).toEqual(['d']);
    expect(new TextDecoder().decode((await store.read('d/e/b.md')).bytes)).toBe('yo');
    expect(restored).toEqual([['d']]);
    expect(said).toEqual(['Restored “d”.']);
  });

  it('keeps no copy past the budget, so the delete can’t be undone', async () => {
    const store = new MemoryStore('N', { 'a.md': 'hello' });
    Object.defineProperty(store, 'capabilities', { value: { ...store.capabilities, systemTrash: true } });
    const { trash } = setup(store);
    const gone = await trash.take('a.md', 'file', { left: 3 });
    expect(gone.copy).toBeNull();
    expect(canBringBack([gone])).toBe(false);
    await expect(store.read('a.md')).rejects.toThrow();
  });
});
