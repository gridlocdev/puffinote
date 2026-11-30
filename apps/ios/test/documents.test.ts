import { beforeEach, describe, expect, it } from 'vitest';
import { NativeStore, NotFoundError, type PuffinoteNative } from '@puffinote/ui';
import { documentsData, sameVersion } from '../src/documents.ts';
import { memoryFiles, type MemoryFiles } from './memoryFiles.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const noop = () => undefined;

function bridgeOver(files: MemoryFiles): PuffinoteNative {
  return {
    ...documentsData(files),
    platform: 'ios',
    onOpenFolder: () => noop,
    setTitle: noop,
    setTitleBarHeight: noop,
    setMenu: noop,
    onCommand: () => noop,
    onCloseRequested: () => noop,
    confirmClose: noop,
    cancelClose: noop,
  };
}

const ROOT = '/var/mobile/Containers/Data/Application/A/Documents/Notes';

describe('the iOS bridge keeps the store contract', () => {
  let files: MemoryFiles;
  let store: NativeStore;
  beforeEach(async () => {
    files = memoryFiles();
    files.nextPick = ROOT;
    const bridge = bridgeOver(files);
    const picked = await bridge.pickFolder();
    store = new NativeStore(bridge, picked!);
  });

  const text = async (p: string) => dec((await store.read(p)).bytes);
  const reason = (p: Promise<unknown>) =>
    p.then(
      () => 'no error',
      (e: unknown) => (e instanceof Error && 'reason' in e ? String(e.reason) : String(e)),
    );

  it('reads back what it wrote, with the version the write returned', async () => {
    const version = await store.write('a.md', enc('hello'));
    const read = await store.read('a.md');
    expect(dec(read.bytes)).toBe('hello');
    expect(read.version).toBe(version);
  });

  it('creates parent folders and lists files and folders with notebook paths', async () => {
    await store.write('deep/er/b.md', enc('b'));
    await store.write('top.md', enc('t'));
    expect((await store.list('')).map((e) => [e.path, e.kind]).sort()).toEqual([
      ['deep', 'dir'],
      ['top.md', 'file'],
    ]);
    expect((await store.list('deep/er')).map((e) => [e.path, e.name, e.size])).toEqual([
      ['deep/er/b.md', 'b.md', 1],
    ]);
  });

  it('refuses a save over a version it did not read', async () => {
    const first = await store.write('a.md', enc('one'));
    files.touch(`${ROOT}/a.md`, 'two, from the Files app');
    expect(await reason(store.write('a.md', enc('mine'), { expected: first }))).toBe('changed');
    expect(await text('a.md')).toBe('two, from the Files app');
  });

  it('does not bring back a file deleted since it was read', async () => {
    const version = await store.write('a.md', enc('one'));
    files.nodes.delete(`${ROOT}/a.md`);
    expect(await reason(store.write('a.md', enc('mine'), { expected: version }))).toBe('changed');
    await expect(store.read('a.md')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses to create over an existing file, and a forced save overwrites', async () => {
    await store.write('a.md', enc('one'));
    expect(await reason(store.write('a.md', enc('new'), { create: true }))).toBe('exists');
    await store.write('a.md', enc('forced'), { force: true });
    expect(await text('a.md')).toBe('forced');
  });

  it('throws NotFoundError for a missing file', async () => {
    await expect(store.read('nope.md')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('moves files and folders, and refuses a taken name', async () => {
    await store.write('a.md', enc('a'));
    await store.write('f/b.md', enc('b'));
    await store.move('a.md', 'f/a2.md');
    expect(await text('f/a2.md')).toBe('a');
    await store.move('f', 'g');
    expect(await text('g/b.md')).toBe('b');
    expect(await reason(store.move('g/a2.md', 'g/b.md'))).toBe('exists');
    expect(await text('g/b.md')).toBe('b');
  });

  it('never moves or deletes the notebook folder itself', async () => {
    await expect(store.bridge.move(ROOT, `${ROOT}-2`)).rejects.toThrow('Forbidden');
    await expect(store.bridge.trash(ROOT)).rejects.toThrow('Forbidden');
  });

  it('deletes for good, so the notebook keeps its own Trash', async () => {
    expect(store.capabilities.systemTrash).toBe(false);
    expect(store.reveal).toBeUndefined();
    expect(store.openExternal).toBeUndefined();
    await store.write('f/g/b.md', enc('b'));
    await store.remove('f');
    expect(await store.list('')).toEqual([]);
  });

  it('leaves the old file and no temp file when a save fails', async () => {
    const version = await store.write('a.md', enc('old'));
    files.failNextRename = true;
    await expect(store.write('a.md', enc('new'), { expected: version })).rejects.toThrow('disk is full');
    expect(await text('a.md')).toBe('old');
    expect([...files.nodes.keys()].filter((p) => p.endsWith('.tmp'))).toEqual([]);
  });

  it('refuses paths outside the picked folders', async () => {
    await expect(store.bridge.read('/etc/hosts')).rejects.toThrow('Forbidden');
  });
});

describe('folders picked on iOS', () => {
  it('keep their path from when they were picked, after the app container moves', async () => {
    const files = memoryFiles();
    files.nextPick = ROOT;
    const first = bridgeOver(files);
    const key = (await first.pickFolder())!;
    await new NativeStore(first, key).write('a.md', enc('kept'));
    // An update moved the app's container: the bookmark now resolves somewhere else.
    const moved = ROOT.replace('/A/', '/B/');
    for (const [p, n] of [...files.nodes]) {
      files.nodes.delete(p);
      files.nodes.set(p.replace('/A/', '/B/'), n);
    }
    files.granted.set(key, moved);
    const later = bridgeOver(files);
    expect(await later.folderGone(key)).toBe(false);
    const store = new NativeStore(later, key);
    expect(dec((await store.read('a.md')).bytes)).toBe('kept');
    expect(store.fileUrl('a.md')).toBe(`capacitor://localhost/_capacitor_file_${moved}/a.md`);
  });

  it('report changes under the path the page knows', async () => {
    const files = memoryFiles();
    files.granted.set(ROOT, '/elsewhere/Notes');
    const bridge = bridgeOver(files);
    await bridge.folderGone(ROOT); // the bridge has read the folders
    const seen: string[][] = [];
    bridge.onChanged((paths) => seen.push([...paths]));
    files.emit(['/elsewhere/Notes/a.md', '/somewhere/else.md']);
    expect(seen).toEqual([[`${ROOT}/a.md`]]);
  });

  it('count as gone only when never granted or no longer a folder; unreachable ones stay', async () => {
    const files = memoryFiles();
    files.granted.set('/gone', '/gone');
    files.granted.set('/offline', undefined);
    const bridge = bridgeOver(files);
    expect(await bridge.folderGone('/never')).toBe(true);
    expect(await bridge.folderGone('/offline')).toBe(false);
    expect(await bridge.folderGone('/gone')).toBe(true);
    await expect(bridge.list('/offline')).rejects.toThrow('can’t be reached');
  });

  it('cancelling the picker opens nothing', async () => {
    expect(await bridgeOver(memoryFiles()).pickFolder()).toBeNull();
  });
});

describe('versions', () => {
  it('match within a millisecond, with the same size and inode', () => {
    expect(sameVersion('1000.4:5:9', '1001:5:9')).toBe(true);
    expect(sameVersion('1000:5:9', '1000:5:10')).toBe(false);
    expect(sameVersion('1000:5:9', '1003:5:9')).toBe(false);
  });
});
