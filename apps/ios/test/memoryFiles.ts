// An in-memory stand-in for the iOS file plugin, with the plugin's refusals: paths outside a granted folder,
// a taken name on a move, a missing file. `failNextRename` makes the next atomic write fail at its rename.
import { CONFLICT_EXISTS, NOT_FOUND } from '@puffinote/ui';
import type { FileStat, Files, Folder } from '../src/files.ts';

interface Node {
  kind: 'file' | 'dir';
  bytes: Uint8Array;
  modified: number;
  ino: number;
}

export interface MemoryFiles extends Files {
  /** Paths and contents, for checks. */
  readonly nodes: Map<string, Node>;
  /** The folder the next pickFolder returns (null: the user cancels). */
  nextPick: string | null;
  /** Folders granted, by key, and where each is now (undefined: unreachable). */
  readonly granted: Map<string, string | undefined>;
  failNextRename: boolean;
  /** Pretend another app wrote `path`. */
  touch(path: string, text: string): void;
  emit(paths: string[]): void;
}

const parent = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/';
const inside = (root: string, p: string) => p === root || p.startsWith(`${root}/`);

export function memoryFiles(): MemoryFiles {
  const nodes = new Map<string, Node>();
  const granted = new Map<string, string | undefined>();
  const listeners = new Set<(paths: readonly string[]) => void>();
  let ino = 1;
  let clock = 1_700_000_000_000;
  const stat = (n: Node): FileStat => ({
    kind: n.kind,
    size: n.kind === 'dir' ? 0 : n.bytes.length,
    modified: n.modified,
    created: n.modified,
    ino: n.ino,
  });
  const confined = (p: string) => {
    if (![...granted.values()].some((r) => r !== undefined && inside(r, p))) throw new Error('Forbidden');
    return p;
  };
  const mkdirs = (p: string) => {
    for (let at = p; at !== '/' && !nodes.has(at); at = parent(at))
      nodes.set(at, { kind: 'dir', bytes: new Uint8Array(), modified: ++clock, ino: ino++ });
  };
  const missing = (p: string) => new Error(`${NOT_FOUND}: ${p.slice(p.lastIndexOf('/') + 1)}`);

  const files: MemoryFiles = {
    nodes,
    granted,
    nextPick: null,
    failNextRename: false,
    touch(path, text) {
      nodes.set(path, { kind: 'file', bytes: new TextEncoder().encode(text), modified: ++clock, ino: ino++ });
    },
    emit(paths) {
      for (const cb of listeners) cb(paths);
    },
    async pickFolder() {
      const p = files.nextPick;
      if (p === null) return null;
      mkdirs(p);
      granted.set(p, p);
      return { key: p, path: p };
    },
    async folders(): Promise<Folder[]> {
      return [...granted].map(([key, path]) => (path === undefined ? { key } : { key, path }));
    },
    async stat(path) {
      const n = nodes.get(confined(path));
      return n ? stat(n) : null;
    },
    async list(dir) {
      if (nodes.get(confined(dir))?.kind !== 'dir') throw missing(dir);
      return [...nodes]
        .filter(([p]) => parent(p) === dir && p !== dir)
        .map(([p, n]) => ({ ...stat(n), name: p.slice(dir.length + 1) }));
    },
    async read(path) {
      const n = nodes.get(confined(path));
      if (!n || n.kind !== 'file') throw missing(path);
      return { bytes: n.bytes.slice(), stat: stat(n) };
    },
    async write(path, bytes) {
      confined(path);
      mkdirs(parent(path));
      const temp = `${parent(path)}/.${path.slice(parent(path).length + 1)}.0123456789ab.tmp`;
      nodes.set(temp, { kind: 'file', bytes: bytes.slice(), modified: ++clock, ino: ino++ });
      if (files.failNextRename) {
        files.failNextRename = false;
        nodes.delete(temp);
        throw new Error('The disk is full');
      }
      const n = nodes.get(temp)!;
      nodes.delete(temp);
      nodes.set(path, n);
      return stat(n);
    },
    async mkdir(path) {
      mkdirs(confined(path));
    },
    async move(from, to) {
      confined(from);
      confined(to);
      const src = nodes.get(from);
      if (!src) throw missing(from);
      const dest = nodes.get(to);
      if (dest && dest !== src) throw new Error(`${CONFLICT_EXISTS}: ${to}`);
      mkdirs(parent(to));
      for (const [p, n] of [...nodes]) {
        if (!inside(from, p)) continue;
        nodes.delete(p);
        nodes.set(to + p.slice(from.length), n);
      }
    },
    async remove(path) {
      if (!nodes.has(confined(path))) throw missing(path);
      for (const p of [...nodes.keys()]) if (inside(path, p)) nodes.delete(p);
    },
    async watch() {},
    onChanged(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    fileUrl: (path) => `capacitor://localhost/_capacitor_file_${path}`,
  };
  return files;
}
