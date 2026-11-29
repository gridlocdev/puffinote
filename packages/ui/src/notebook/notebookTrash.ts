import type { NotebookStore } from '../platform/notebookStore.ts';
import { baseName, joinPath, parentOf } from '../platform/paths.ts';
import { copyOf, writeCopy, type FileCopy } from './fileCopy.ts';
import {
  clearTrashEntry,
  emptyTrash,
  freeName,
  hasNotebookTrash,
  listTrash,
  moveToTrash,
  restoreFromTrash,
  type TrashItem,
} from './trash.ts';

/** What the Trash needs of the notebook. */
export interface TrashHost {
  readonly store: NotebookStore;
  /** Whether the notebook closed; a closed notebook changes no files. */
  closed(): boolean;
  /** Run `fn` in its turn with new notes, renames, moves and deletes, one at a time. */
  exclusive<T>(fn: () => Promise<T>): Promise<T>;
  /** Items came back at `paths`: show them. */
  restored(paths: readonly string[]): Promise<void>;
  notify(kind: 'info' | 'error', text: string): void;
  report(e: unknown): void;
}

/**
 * A deleted file or folder, with what Undo needs to bring it back: its entry in the notebook's Trash, or (on the
 * desktop) a copy in memory. Neither when it was too big to keep.
 */
export interface Gone {
  readonly path: string;
  readonly item: TrashItem | null;
  readonly copy: FileCopy | null;
}

/** Whether Undo can bring every one of `gone` back. */
export function canBringBack(gone: readonly Gone[]): boolean {
  return gone.length > 0 && gone.every((g) => g.item || g.copy);
}

/**
 * Where deleted files go (PRD §6.1): the notebook's own Trash on the stores without a system Trash (browser,
 * NAS), the system's on the desktop.
 */
export class NotebookTrash {
  readonly #host: TrashHost;

  constructor(host: TrashHost) {
    this.#host = host;
  }

  /** Whether deleted files go to the notebook's own Trash rather than the system's. */
  get available(): boolean {
    return hasNotebookTrash(this.#host.store);
  }

  /**
   * Delete `path`, a `kind`, to the notebook's Trash or the system's. On the desktop it is read into memory
   * first, spending `budget.left` bytes, so Undo can write it back; past the budget it can't be undone.
   * Throws when it failed.
   */
  async take(path: string, kind: 'file' | 'dir', budget: { left: number }): Promise<Gone> {
    const { store } = this.#host;
    if (this.available) return { path, item: await moveToTrash(store, path, kind), copy: null };
    const copy = await copyOf(store, path, kind, budget).catch(() => null);
    await store.remove(path);
    return { path, item: null, copy };
  }

  /**
   * Bring `gone` back (Undo after a delete): from the notebook's Trash, or written back from memory. Each goes
   * where it was, under a free name when that is taken. Returns the paths they went to.
   */
  async bringBack(gone: readonly Gone[]): Promise<string[]> {
    const items = gone.flatMap((g) => (g.item ? [g.item] : []));
    if (items.length > 0) return this.restore(items);
    const host = this.#host;
    const put = await host.exclusive(async () => {
      const out: string[] = [];
      for (const g of gone) {
        if (host.closed() || !g.copy) continue;
        try {
          const dir = parentOf(g.path);
          const at = joinPath(dir, await freeName(host.store, dir, baseName(g.path)));
          await writeCopy(host.store, g.copy, at);
          out.push(at);
        } catch (e) {
          host.report(e);
        }
      }
      if (out.length > 0) await host.restored(out);
      return out;
    });
    this.#sayRestored(
      gone.map((g) => g.path),
      put,
    );
    return put;
  }

  /** What is in the notebook's Trash, newest first (none on the desktop, whose files go to the system Trash). */
  async items(): Promise<TrashItem[]> {
    if (!this.available) return [];
    return listTrash(this.#host.store);
  }

  /**
   * Put trashed items back where they were, under a free name when the old one is taken (never overwriting).
   * Returns the paths they went to. Restores wait their turn with new notes, renames, moves and deletes, so a
   * free name is still free when the item lands, and the file tree shows it before the next one runs.
   */
  async restore(items: readonly TrashItem[]): Promise<string[]> {
    const host = this.#host;
    const out = await host.exclusive(async () => {
      const put: string[] = [];
      if (host.closed()) return put;
      for (const item of items) {
        try {
          put.push(await restoreFromTrash(host.store, item));
        } catch (e) {
          host.report(e);
          continue;
        }
        // The item is back; a leftover in the Trash folder is reported but doesn't undo that.
        await clearTrashEntry(host.store, item).catch((e: unknown) => host.report(e));
      }
      if (put.length > 0) await host.restored(put);
      return put;
    });
    this.#sayRestored(
      items.map((i) => i.path),
      out,
    );
    return out;
  }

  /** The status bar says what came back, and under which name when the old one was taken. */
  #sayRestored(was: readonly string[], out: readonly string[]): void {
    if (out.length === 0) return;
    const renamed = was.length === 1 && out[0] !== was[0];
    if (out.length === 1) {
      this.#host.notify(
        'info',
        renamed
          ? `Restored “${baseName(was[0]!)}” as “${baseName(out[0]!)}”: the name was taken.`
          : `Restored “${baseName(out[0]!)}”.`,
      );
    } else this.#host.notify('info', `Restored ${out.length} items.`);
  }

  /** Delete everything in the notebook's Trash for good (the shell confirms first). */
  async empty(): Promise<boolean> {
    const host = this.#host;
    if (host.closed() || !this.available) return false;
    try {
      await emptyTrash(host.store);
    } catch (e) {
      host.report(e);
      return false;
    }
    host.notify('info', 'The notebook’s Trash is empty.');
    return true;
  }
}
