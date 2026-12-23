import {
  ConflictError,
  NotFoundError,
  type Entry,
  type FileData,
  type NotebookStore,
  type StoreCapabilities,
  type WriteOptions,
} from './notebookStore.ts';
import { baseName } from './paths.ts';

/** A directory entry from the main process, with an absolute path. */
export interface NativeEntry {
  readonly path: string;
  readonly name: string;
  readonly kind: 'file' | 'dir';
  readonly size: number;
  readonly modified: number;
  readonly created?: number;
}

export interface NativeMenuItem {
  readonly label?: string;
  readonly command?: string;
  readonly accelerator?: string;
  readonly enabled?: boolean;
  readonly checked?: boolean;
  readonly role?: string;
  readonly type?: 'normal' | 'separator' | 'checkbox' | 'submenu';
  readonly submenu?: readonly NativeMenuItem[];
}

/**
 * The bridge to the desktop or iOS app (`window.puffinoteNative`). Paths are absolute; the
 * NativeStore maps them to notebook paths. Errors cross IPC as messages; conflicts start with CONFLICT_*.
 */
export interface PuffinoteNative {
  readonly platform: string;
  pickFolder(): Promise<string | null>;
  /**
   * True when a notebook folder opened before is clearly deleted: its parent folder is there and it isn't.
   * False when it's there, or when it can't be told (an unplugged drive, a server that's off).
   */
  folderGone(path: string): Promise<boolean>;
  list(dir: string): Promise<NativeEntry[]>;
  /** The bytes, their mtime, and their version: the mtime, size and inode, compared whole on save. */
  read(path: string): Promise<{ bytes: Uint8Array; modified: number; version: string }>;
  write(
    path: string,
    bytes: Uint8Array,
    expected: string | null,
    force: boolean,
    create: boolean,
  ): Promise<string>;
  mkdir(path: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  /**
   * Moves to the OS trash, or deletes for good where `systemTrash` is false (iOS): there the notebook keeps
   * its own Trash, and this only empties it.
   */
  trash(path: string): Promise<void>;
  /** Whether `trash` moves to an OS trash. Absent means it does (the desktop app). */
  readonly systemTrash?: boolean;
  /**
   * The OS shows the keyboard bar's buttons over the keys itself (the iPad's shortcut bar), and sends them as
   * commands through `onCommand`. Absent means the page draws the keyboard bar.
   */
  readonly keyboardBar?: boolean;
  /** Show the file in Finder or the file manager. Absent where there is none (iOS). */
  reveal?(path: string): Promise<void>;
  /** Open the file in its default app. Absent where there is none (iOS). */
  openExternal?(path: string): Promise<void>;
  /**
   * Ask where to save a PDF (suggesting `name`), lay `html` out for print and write it there. False when the
   * user cancels. Absent where the page opens the print dialog instead (Windows, Linux) or can't print (iOS).
   */
  savePdf?(html: string, name: string): Promise<boolean>;
  /** A URL the renderer can load the file from (a custom protocol in the desktop app). */
  fileUrl(path: string): string;
  /** Watch the notebook folder; `null` stops watching. */
  watch(root: string | null): void;
  onChanged(cb: (paths: readonly string[]) => void): () => void;
  /** A folder to open as the notebook: from the command line, the Dock, or a second launch. */
  onOpenFolder(cb: (path: string) => void): () => void;
  setTitle(title: string, dirty: boolean): void;
  /** Centre the macOS traffic lights in a title bar this tall. */
  setTitleBarHeight(height: number): void;
  setMenu(menu: readonly NativeMenuItem[]): void;
  onCommand(cb: (id: string) => void): () => void;
  onCloseRequested(cb: () => void): () => void;
  confirmClose(): void;
  cancelClose(): void;
}

export const CONFLICT_CHANGED = 'PUFFINOTE_CONFLICT_CHANGED';
export const CONFLICT_EXISTS = 'PUFFINOTE_CONFLICT_EXISTS';
export const NOT_FOUND = 'PUFFINOTE_NOT_FOUND';

/** The app's bridge, or null in a plain browser. */
export function nativeBridge(): PuffinoteNative | null {
  return (globalThis as { puffinoteNative?: PuffinoteNative }).puffinoteNative ?? null;
}

/**
 * A notebook folder on disk, through the desktop or iOS app's bridge. Versions are the mtime,
 * size and inode.
 */
export class NativeStore implements NotebookStore {
  readonly kind = 'native' as const;
  readonly name: string;
  readonly capabilities: StoreCapabilities;
  readonly bridge: PuffinoteNative;
  /** The notebook folder's absolute path, with `/` separators. */
  readonly root: string;
  readonly reveal?: (path: string) => Promise<void>;
  readonly openExternal?: (path: string) => Promise<void>;

  constructor(bridge: PuffinoteNative, root: string) {
    this.bridge = bridge;
    // macOS and Windows disks ignore case by default; Linux ones don't.
    // An iOS folder may be on any provider (On My iPhone, iCloud Drive, a server), so its case rule is unknown.
    const folds = bridge.platform === 'darwin' || bridge.platform === 'win32';
    this.capabilities = {
      watch: true,
      reveal: !!bridge.reveal,
      openExternal: !!bridge.openExternal,
      systemTrash: bridge.systemTrash !== false,
      ...(bridge.platform === 'ios' ? {} : { ignoresCase: folds }),
    };
    const { reveal, openExternal } = bridge;
    if (reveal) this.reveal = (path) => reveal.call(bridge, this.abs(path));
    if (openExternal) this.openExternal = (path) => openExternal.call(bridge, this.abs(path));
    // Watch events are mapped to '/' separators before they are compared with the root, so the root is held
    // with '/' too: a Windows root kept with backslashes never matched one.
    this.root = root.replace(/\\/g, '/').replace(/\/+$/, '');
    this.name = baseName(this.root);
  }

  async list(dir: string): Promise<Entry[]> {
    const entries = await this.call(() => this.bridge.list(this.abs(dir)));
    return entries.map((e) => ({ ...e, path: dir ? `${dir}/${e.name}` : e.name }));
  }

  async read(path: string): Promise<FileData> {
    const f = await this.call(() => this.bridge.read(this.abs(path)));
    return { bytes: f.bytes, version: f.version };
  }

  async write(path: string, bytes: Uint8Array, opts: WriteOptions = {}): Promise<string | null> {
    const expected = opts.expected ?? null;
    return await this.call(() =>
      this.bridge.write(this.abs(path), bytes, expected, opts.force ?? false, opts.create ?? false),
    );
  }

  mkdir(path: string): Promise<void> {
    return this.call(() => this.bridge.mkdir(this.abs(path)));
  }

  move(from: string, to: string): Promise<void> {
    return this.call(() => this.bridge.move(this.abs(from), this.abs(to)));
  }

  remove(path: string): Promise<void> {
    return this.call(() => this.bridge.trash(this.abs(path)));
  }

  fileUrl(path: string): string | null {
    return this.bridge.fileUrl(this.abs(path));
  }

  watch(onChange: (paths: readonly string[]) => void): () => void {
    this.bridge.watch(this.abs(''));
    const off = this.bridge.onChanged((paths) => {
      const fold = (p: string) => (this.capabilities.ignoresCase ? p.toLowerCase() : p);
      const prefix = fold(this.root + '/');
      onChange(
        paths
          .map((p) => p.replace(/\\/g, '/'))
          .filter((p) => fold(p).startsWith(prefix))
          .map((p) => p.slice(prefix.length)),
      );
    });
    return () => {
      off();
      this.bridge.watch(null);
    };
  }

  /** The absolute path for the bridge, in the platform's own separators. */
  private abs(path: string): string {
    const full = path ? `${this.root}/${path}` : this.root;
    return this.bridge.platform === 'win32' ? full.replace(/\//g, '\\') : full;
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message.includes(CONFLICT_CHANGED)) {
        throw new ConflictError('changed', 'The file changed on disk since it was opened.');
      }
      if (message.includes(CONFLICT_EXISTS))
        throw new ConflictError('exists', 'That name is already taken there.');
      if (message.includes(NOT_FOUND)) throw new NotFoundError(message.replace(/.*NOT_FOUND:?\s*/, ''));
      throw e;
    }
  }
}
