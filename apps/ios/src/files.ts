/**
 * The file calls the iOS bridge needs, on folders the user picked in the Files picker (PRD §3.3). `pluginFiles`
 * is the real one, over the app's own Swift plugin (ios/App/App/PuffinoteFilesPlugin.swift); tests pass an
 * in-memory one. Paths are absolute, as the plugin sees them now.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface FileStat {
  readonly kind: 'file' | 'dir';
  readonly size: number;
  /** Last modified, in ms since the epoch. */
  readonly modified: number;
  readonly created: number;
  readonly ino: number;
}

/** A granted folder: `key` is the path it had when picked, `path` where it is now (absent: not reachable now). */
export interface Folder {
  readonly key: string;
  readonly path?: string;
}

export interface Files {
  /** Ask the user for a folder; null when they cancel. */
  pickFolder(): Promise<Required<Folder> | null>;
  /** Every folder granted so far. */
  folders(): Promise<Folder[]>;
  stat(path: string): Promise<FileStat | null>;
  /** The entries in a folder; our own temp files are left out. Throws NOT_FOUND when there is no folder. */
  list(dir: string): Promise<(FileStat & { readonly name: string })[]>;
  /** The file's bytes and the stat of exactly those bytes. */
  read(path: string): Promise<{ bytes: Uint8Array; stat: FileStat }>;
  /** Replaces the file atomically (temp file, then rename), creating its folder; returns the new stat. */
  write(path: string, bytes: Uint8Array): Promise<FileStat>;
  mkdir(path: string): Promise<void>;
  /** Moves a file or folder; refuses a taken name (CONFLICT_EXISTS) unless it is the same file. */
  move(from: string, to: string): Promise<void>;
  /** Deletes for good. */
  remove(path: string): Promise<void>;
  /** Watch one folder for other apps' changes; null stops. */
  watch(path: string | null): Promise<void>;
  onChanged(cb: (paths: readonly string[]) => void): () => void;
  /** A URL the web view can load the file from. */
  fileUrl(path: string): string;
}

interface Plugin {
  pickFolder(): Promise<Partial<Required<Folder>>>;
  folders(): Promise<{ folders: Folder[] }>;
  stat(o: { path: string }): Promise<{ stat?: FileStat }>;
  list(o: { path: string }): Promise<{ entries: (FileStat & { name: string })[] }>;
  read(o: { path: string }): Promise<{ data: string; stat: FileStat }>;
  write(o: { path: string; data: string }): Promise<{ stat: FileStat }>;
  mkdir(o: { path: string }): Promise<void>;
  move(o: { path: string; to: string }): Promise<void>;
  remove(o: { path: string }): Promise<void>;
  watch(o: { path?: string }): Promise<void>;
  addListener(event: 'changed', cb: (e: { paths: string[] }) => void): Promise<PluginListenerHandle>;
}

/** Bytes per String.fromCharCode call when encoding base64, to stay under the argument limit. */
const BASE64_CHUNK = 0x8000;

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK)
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK));
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function pluginFiles(): Files {
  const p = registerPlugin<Plugin>('PuffinoteFiles');
  return {
    async pickFolder() {
      const { key, path } = await p.pickFolder();
      return key && path ? { key, path } : null;
    },
    async folders() {
      return (await p.folders()).folders;
    },
    async stat(path) {
      return (await p.stat({ path })).stat ?? null;
    },
    async list(dir) {
      return (await p.list({ path: dir })).entries;
    },
    async read(path) {
      const { data, stat } = await p.read({ path });
      return { bytes: fromBase64(data), stat };
    },
    async write(path, bytes) {
      return (await p.write({ path, data: toBase64(bytes) })).stat;
    },
    mkdir: (path) => p.mkdir({ path }),
    move: (from, to) => p.move({ path: from, to }),
    remove: (path) => p.remove({ path }),
    watch: (path) => p.watch(path === null ? {} : { path }),
    onChanged(cb) {
      const handle = p.addListener('changed', (e) => cb(e.paths));
      return () => {
        handle.then((h) => h.remove()).catch((e: unknown) => console.warn(e));
      };
    },
    fileUrl: (path) => Capacitor.convertFileSrc(`file://${path}`),
  };
}
