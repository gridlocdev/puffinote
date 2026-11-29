import { ConflictError, type NotebookStore } from '../platform/notebookStore.ts';
import { joinPath } from '../platform/paths.ts';

/**
 * A deleted file or folder kept in memory, so Undo can write it back (PRD §6.1). The desktop deletes to the
 * system Trash, which the app can't read back; the copy goes when the window closes. Paths are relative to the
 * item itself, so it can come back under another name.
 */
export interface FileCopy {
  readonly kind: 'file' | 'dir';
  /** The folders inside it, outermost first (a folder item only). */
  readonly dirs: readonly string[];
  /** Its files: `''` for a file item itself. */
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
}

/** The most one delete keeps in memory for Undo: past this it can't be undone, and the shell says so first. */
export const COPY_LIMIT = 200 * 1024 * 1024;

/**
 * Read `path` into memory, spending `budget.left` bytes. Null when it holds more than is left (nothing is kept
 * then). Throws when it can't be read.
 */
export async function copyOf(
  store: NotebookStore,
  path: string,
  kind: 'file' | 'dir',
  budget: { left: number },
): Promise<FileCopy | null> {
  if (kind === 'file') {
    const { bytes } = await store.read(path);
    if (bytes.length > budget.left) return null;
    budget.left -= bytes.length;
    return { kind, dirs: [], files: [{ path: '', bytes }] };
  }
  const dirs: string[] = [];
  const files: { path: string; bytes: Uint8Array }[] = [];
  const walk = async (rel: string): Promise<boolean> => {
    for (const e of await store.list(within(path, rel))) {
      const inner = within(rel, e.name);
      if (e.kind === 'dir') {
        dirs.push(inner);
        if (!(await walk(inner))) return false;
        continue;
      }
      if (e.size > budget.left) return false;
      const { bytes } = await store.read(e.path);
      if (bytes.length > budget.left) return false;
      budget.left -= bytes.length;
      files.push({ path: inner, bytes });
    }
    return true;
  };
  return (await walk('')) ? { kind, dirs, files } : null;
}

/** Write `copy` back at `at`, which must be free. Never overwrites a file that is there. */
export async function writeCopy(store: NotebookStore, copy: FileCopy, at: string): Promise<void> {
  if (copy.kind === 'file') {
    await store.write(at, copy.files[0]!.bytes, { create: true });
    return;
  }
  for (const d of ['', ...copy.dirs]) {
    await store.mkdir(within(at, d)).catch((e: unknown) => {
      if (!(e instanceof ConflictError)) throw e;
    });
  }
  for (const f of copy.files) await store.write(within(at, f.path), f.bytes, { create: true });
}

/** `rel` inside `root`: the root itself for `''`. */
function within(root: string, rel: string): string {
  return rel ? joinPath(root, rel) : root;
}
