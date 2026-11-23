import { MemoryStore } from './memoryStore.ts';
import {
  NotFoundError,
  type Entry,
  type FileData,
  type NotebookStore,
  type StoreCapabilities,
  type StoreKind,
  type WriteOptions,
} from './notebookStore.ts';
import { isWithin } from './paths.ts';

/** Puffinote's own folder in a notebook (`stateDir` in notebook/tree.ts). */
const STATE_DIR = '.puffinote';

/**
 * One Markdown file opened on its own (PRD §3.2): a notebook whose only note is `file`, a name in `inner`'s
 * top folder. The note reads and saves through `inner`; pictures beside it are read from there too, so the
 * note shows them. Puffinote's own state (session, settings, trash) stays in memory, so nothing is written
 * next to the file, and any other change to the folder is refused.
 */
export class SingleFileStore implements NotebookStore {
  readonly kind: StoreKind;
  readonly name: string;
  readonly capabilities: StoreCapabilities;
  readonly file: string;
  private readonly inner: NotebookStore;
  private readonly state = new MemoryStore();

  constructor(inner: NotebookStore, file: string) {
    this.inner = inner;
    this.file = file;
    this.kind = inner.kind;
    // The folder's name, so the window reads "Note.md — Documents".
    this.name = inner.name;
    this.capabilities = inner.capabilities;
  }

  async list(dir: string): Promise<Entry[]> {
    if (isWithin(dir, STATE_DIR) && dir !== '') return this.state.list(dir);
    if (dir !== '') throw new NotFoundError(dir);
    const [outside, own] = await Promise.all([this.inner.list(''), this.state.list('')]);
    return [...outside.filter((e) => e.kind === 'file' && e.name === this.file), ...own];
  }

  read(path: string): Promise<FileData> {
    if (this.isState(path)) return this.state.read(path);
    // The note, or a picture it shows.
    return this.inner.read(path);
  }

  write(path: string, bytes: Uint8Array, opts?: WriteOptions): Promise<string | null> {
    if (path === this.file) return this.inner.write(path, bytes, opts);
    if (this.isState(path)) return this.state.write(path, bytes, opts);
    return Promise.reject(this.refused());
  }

  mkdir(path: string): Promise<void> {
    return this.isState(path) ? this.state.mkdir(path) : Promise.reject(this.refused());
  }

  move(from: string, to: string): Promise<void> {
    return this.isState(from) && this.isState(to)
      ? this.state.move(from, to)
      : Promise.reject(this.refused());
  }

  remove(path: string): Promise<void> {
    return this.isState(path) ? this.state.remove(path) : Promise.reject(this.refused());
  }

  fileUrl(path: string): string | null {
    return this.isState(path) ? null : this.inner.fileUrl(path);
  }

  watch(onChange: (paths: readonly string[]) => void): () => void {
    if (!this.inner.watch) return () => {};
    return this.inner.watch((paths) => {
      const mine = paths.filter((p) => p === this.file);
      if (mine.length > 0) onChange(mine);
    });
  }

  reveal(path: string): Promise<void> {
    return this.inner.reveal?.(path) ?? Promise.resolve();
  }

  openExternal(path: string): Promise<void> {
    return this.inner.openExternal?.(path) ?? Promise.resolve();
  }

  private isState(path: string): boolean {
    return path !== '' && isWithin(path, STATE_DIR);
  }

  private refused(): Error {
    return new Error(`This window edits only “${this.file}”.`);
  }
}
