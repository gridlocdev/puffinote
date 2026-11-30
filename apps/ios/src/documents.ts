/**
 * The data half of the `puffinoteNative` bridge on iOS (PRD §3.3), built on `Files` and keeping the desktop
 * app's file rules: versions are the mtime, size and inode; a save checks the version first and refuses on a
 * mismatch; a new note is refused where a file exists; writes are atomic; notebook folders never move.
 *
 * A folder's path inside an iOS app's container changes when the app is reinstalled or updated, so the page
 * is given each folder by the path it had when it was picked (its key), which Recent Notebooks keeps, and the
 * bridge maps keys to where the folders are now.
 */
import {
  CONFLICT_CHANGED,
  CONFLICT_EXISTS,
  NOT_FOUND,
  type NativeEntry,
  type PuffinoteNative,
} from '@puffinote/ui';
import type { FileStat, Files, Folder } from './files.ts';

export type DocumentsData = Pick<
  PuffinoteNative,
  | 'pickFolder'
  | 'folderGone'
  | 'list'
  | 'read'
  | 'write'
  | 'mkdir'
  | 'move'
  | 'trash'
  | 'systemTrash'
  | 'fileUrl'
  | 'watch'
  | 'onChanged'
>;

/** A file's version for conflict checks: its mtime, size and inode (as the desktop app's). */
export function fileVersion(s: FileStat): string {
  return `${s.modified}:${s.size}:${s.ino}`;
}

/** Whether two `fileVersion`s are the same file state: the size and inode match, the mtime within 1 ms. */
export function sameVersion(a: string, b: string): boolean {
  const [am, as, ai] = a.split(':');
  const [bm, bs, bi] = b.split(':');
  return as === bs && ai === bi && Math.abs(Number(am) - Number(bm)) <= 1;
}

const baseName = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const inside = (root: string, p: string): boolean => p === root || p.startsWith(`${root}/`);

export function documentsData(files: Files): DocumentsData {
  /** Granted folders: key → where it is now (absent when it can't be reached now). */
  let folders = new Map<string, string | undefined>();
  let loaded: Promise<void> | null = null;
  const load = (): Promise<void> =>
    (loaded ??= files.folders().then((list: Folder[]) => {
      folders = new Map(list.map((f) => [f.key, f.path]));
    }));

  /** The key of the folder holding `p`, the longest first (a notebook picked inside another). */
  const keyOf = (p: string): string | undefined =>
    [...folders.keys()].filter((k) => inside(k, p)).sort((a, b) => b.length - a.length)[0];

  /** Where `p` (under a key) is now. */
  const real = (p: string): string => {
    const key = keyOf(p);
    if (key === undefined) throw new Error('Forbidden');
    const now = folders.get(key);
    if (now === undefined) throw new Error(`${NOT_FOUND}: “${baseName(key)}” can’t be reached right now.`);
    return now + p.slice(key.length);
  };

  /** `p` as the page knows it, from where it is now; null when it is in no granted folder. */
  const logical = (p: string): string | null => {
    let best: [string, string] | null = null;
    for (const [key, now] of folders)
      if (now !== undefined && inside(now, p) && (!best || now.length > best[1].length)) best = [key, now];
    return best ? best[0] + p.slice(best[1].length) : null;
  };

  // One call at a time, in order: a save can't overtake the move before it.
  let last: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const task = async (): Promise<T> => {
      await load();
      return await fn();
    };
    const next = last.then(task, task);
    last = next;
    return next;
  };

  return {
    systemTrash: false,

    pickFolder: () =>
      serial(async () => {
        const picked = await files.pickFolder();
        if (!picked) return null;
        folders.set(picked.key, picked.path);
        return picked.key;
      }),

    // A folder that can't be reached now (its provider is off) may come back, so only a folder the plugin
    // never granted, or whose path is there and empty of it, counts as gone.
    folderGone: (path) =>
      serial(async () => {
        if (!folders.has(path)) return true;
        const now = folders.get(path);
        if (now === undefined) return false;
        const s = await files.stat(now);
        return s?.kind !== 'dir';
      }),

    list: (dir) =>
      serial(async () => {
        const entries = await files.list(real(dir));
        return entries.map((e): NativeEntry => ({
          path: `${dir}/${e.name}`,
          name: e.name,
          kind: e.kind,
          size: e.size,
          modified: e.modified,
          created: e.created,
        }));
      }),

    read: (path) =>
      serial(async () => {
        const { bytes, stat } = await files.read(real(path));
        return { bytes, modified: stat.modified, version: fileVersion(stat) };
      }),

    write: (path, bytes, expected, force, create) =>
      serial(async () => {
        const at = real(path);
        const s = await files.stat(at);
        if (create && s) throw new Error(`${CONFLICT_EXISTS}: ${baseName(path)}`);
        if (!force && expected !== null && (!s || !sameVersion(fileVersion(s), expected)))
          throw new Error(`${CONFLICT_CHANGED}: the file changed on disk`);
        return fileVersion(await files.write(at, bytes));
      }),

    mkdir: (path) => serial(() => files.mkdir(real(path))),

    move: (from, to) =>
      serial(async () => {
        if (folders.has(from) || folders.has(to)) throw new Error('Forbidden');
        if (from === to) return;
        if (inside(from, to)) throw new Error('A folder can’t move into itself');
        await files.move(real(from), real(to));
      }),

    trash: (path) =>
      serial(async () => {
        if (folders.has(path)) throw new Error('Forbidden');
        await files.remove(real(path));
      }),

    fileUrl: (path) => {
      try {
        return files.fileUrl(real(path));
      } catch {
        // Not loaded yet, or not reachable: the picture shows as missing.
        return '';
      }
    },

    watch: (root) => {
      const run = serial(() => files.watch(root === null ? null : real(root)));
      run.catch((e: unknown) => console.warn('Puffinote can’t watch the folder for changes:', e));
    },

    onChanged: (cb) =>
      files.onChanged((paths) => {
        const mapped = paths.map(logical).filter((p): p is string => p !== null);
        if (mapped.length) cb(mapped);
      }),
  };
}
