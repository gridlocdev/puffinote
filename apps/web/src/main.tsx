import { effect } from '@preact/signals';
import { render } from 'preact';
import {
  after,
  type Cancel,
  followBack,
  followKeyboard,
  followLongPress,
  followSidebarSwipe,
  followTrackpadSwipe,
  localPrefs,
  makeControlsTabStops,
  pickImportFiles,
  Shell,
  ShellModel,
  type RecentNotebook,
} from '@puffinote/ui';
import '@puffinote/ui/styles.css';
import { Launcher, recentKey, recentPlace } from './launcher.ts';
import { nativeMenu } from './nativeMenu.ts';
import { Welcome } from './Welcome.tsx';
import './welcome.css';

const host = await Launcher.detect();
/** The desktop app opens a Markdown file on its own in a window of its own (PRD §3.2). */
const singleFile = host.native ? new URLSearchParams(location.search).get('file') : null;
const model = new ShellModel({
  singleFile: singleFile !== null,
  // The desktop app brings the folder dialog straight up; a NAS shows the server's folders on the welcome
  // screen. A plain browser has only its own notebook, so the command is hidden there.
  openNotebook: singleFile
    ? undefined
    : host.native
      ? (): void => {
          launcher.openFolder().catch(launcher.reportError);
        }
      : host.kind === 'nas'
        ? (): void => launcher.close()
        : undefined,
  closeNotebook: singleFile ? undefined : (): void => launcher.close(),
  // The file dialog needs a click in the page; the desktop menu bar can't give it one, and Finder is there. The
  // iOS app has no menu bar and no Finder, so it picks files in the page as a browser does.
  pickFiles: host.native && host.native.platform !== 'ios' ? undefined : pickImportFiles,
  recentNotebooks: (): RecentNotebook[] =>
    launcher.available().map((r) => {
      const key = recentKey(r);
      return { key, name: r.name, place: recentPlace(r), current: key === launcher.current.value };
    }),
  openRecent: (key) => {
    launcher.openRecent(key).catch(launcher.reportError);
  },
  titleBar: host.native?.platform === 'darwin',
  keyboardBar: host.native?.keyboardBar === true,
  setTitleBarHeight: (h) => host.native?.setTitleBarHeight(h),
});
const launcher = new Launcher(model, localPrefs, host);
document.documentElement.dataset.host = host.kind;
// Phones and touch screens (PRD §6.5): the page sizes itself above the on-screen keyboard, a long press opens
// a context menu, a swipe hides or brings back the sidebar, and Back closes what is open over the note. The
// desktop app has no Back. Two fingers swiped sideways on a trackpad hide or bring back the sidebar too.
makeControlsTabStops();
followKeyboard();
followLongPress();
followSidebarSwipe(model);
followTrackpadSwipe(model);
if (!host.native || host.native.platform === 'ios') followBack(model);

const app = document.getElementById('app')!;
app.replaceChildren(); // index.html's "Starting Puffinote…", shown until the script got this far
render(<Shell model={model} prefs={localPrefs} welcome={<Welcome launcher={launcher} />} />, app);
if (singleFile !== null) {
  await launcher.openSingleFile(singleFile);
} else {
  // Before start, so a folder passed at launch opens instead of the last notebook.
  host.native?.onOpenFolder((path) => launcher.requestFolder(path));
  await launcher.start();
}
// Dev-only handle for poking at the app from the console.
if (import.meta.env.DEV) Object.assign(globalThis, { puffinote: { model, launcher } });

// ── Desktop and iOS apps ────────────────────────────────────────────────────────────
const native = host.native;
if (native) {
  const catalog = model.menuCatalog;
  // Menu accelerators fire before the page sees the key. In a text field other than the note (a dialog, the
  // filter box), the note's commands give the field its usual behaviour instead (⌘A selects its text).
  const TEXT_FALLBACK: Record<string, string> = {
    'edit.selectAll': 'selectAll',
    'edit.undo': 'undo',
    'edit.redo': 'redo',
  };
  native.onCommand((id) => {
    const field = document.activeElement?.closest('input, textarea, select, [contenteditable]');
    const inField = !!field && !field.classList.contains('pn-input');
    if ((inField || model.overlay.value) && /^(edit|format|insert)\./.test(id)) {
      const fallback = TEXT_FALLBACK[id];
      if (fallback && inField) document.execCommand(fallback);
      return;
    }
    // A question someone waits on takes no menu commands (the catalog's gate). Quit and Open Folder still
    // work; they aren't catalog commands, and their own question replaces it, answering it as cancelled.
    if (model.overlay.value && !catalog.get(id)?.global) return;
    void catalog.run(id);
  });
  native.onCloseRequested(() => {
    // iOS doesn't ask before it suspends the app, and may end it in the background: keep the recovery copies
    // up to date and save what auto-save would have saved, with no question to answer (PRD §3.3).
    if (native.platform === 'ios') {
      const nb = model.notebook.peek();
      nb?.flushRecovery();
      if (nb?.config.settings.peek().autoSave) nb.saveAll().catch(model.report);
      return;
    }
    model
      .confirmDiscardAll()
      .then((ok) => (ok ? native.confirmClose() : native.cancelClose()))
      .catch(model.report);
  });

  effect(() => {
    const nb = model.notebook.value;
    native.setTitle(model.title.value, !!nb?.tabs.value.some((t) => t.dirty.value));
  });

  // Rebuild the menu when enabled/checked states may have moved; coalesced to one send.
  let queued: Cancel | null = null;
  effect(() => {
    void model.menuInputs.value;
    if (queued) return;
    queued = after(30, () => {
      queued = null;
      native.setMenu(nativeMenu(catalog));
    });
  });
}
