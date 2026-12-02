/**
 * Puts the `puffinoteNative` bridge in place on iOS (PRD §3.3), so the web client opens folders picked in the
 * Files picker exactly as it opens folders on disk with the desktop app's bridge.
 */
import { App } from '@capacitor/app';
import type { PuffinoteNative } from '@puffinote/ui';
import { documentsData } from './documents.ts';
import { pluginFiles } from './files.ts';

const data = documentsData(pluginFiles());
const noop = (): void => undefined;
const listen = (event: 'pause' | 'resume', fn: () => void): (() => void) => {
  const handle = event === 'pause' ? App.addListener('pause', fn) : App.addListener('resume', fn);
  return () => {
    handle.then((h) => h.remove()).catch((e: unknown) => console.warn(e));
  };
};

/**
 * An iPad: iOS puts the keyboard bar's buttons in its own shortcut bar there (MainViewController.swift). An iPad
 * asks for desktop pages, so it says "Macintosh", but a Mac has no touch screen.
 */
const iPad = /iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;

/** The folder being watched, and who hears about it: coming back to the app makes them look again. */
let watched: string | null = null;
const listeners = new Set<(paths: readonly string[]) => void>();

const bridge: PuffinoteNative = {
  ...data,
  platform: 'ios',
  watch(root) {
    watched = root;
    data.watch(root);
  },
  onChanged(cb) {
    const off = data.onChanged(cb);
    listeners.add(cb);
    return () => {
      off();
      listeners.delete(cb);
    };
  },
  keyboardBar: iPad,
  // iOS has no command line, Dock, title bar or menu bar.
  onOpenFolder: () => noop,
  setTitle: noop,
  setTitleBarHeight: noop,
  setMenu: noop,
  // The iPad shortcut bar's buttons run commands as a menu bar would.
  onCommand(cb) {
    const run = (e: Event) => cb((e as CustomEvent<string>).detail);
    addEventListener('puffinote-command', run);
    return () => removeEventListener('puffinote-command', run);
  },
  // iOS never asks to close; it suspends the app. Going to the background is when Puffinote finishes saving.
  onCloseRequested: (fn) => listen('pause', fn),
  confirmClose: noop,
  cancelClose: noop,
};

// Other apps may have changed the folder while Puffinote was in the background. An empty list means "look again".
listen('resume', () => {
  if (watched !== null) for (const cb of listeners) cb([]);
});

Object.assign(globalThis, { puffinoteNative: bridge });
