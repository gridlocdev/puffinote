// Runs in the page before its own scripts: gives it `puffinoteNative` (`PuffinoteNative` in packages/ui), the only way it
// reaches the desktop app. `__HOST__` is replaced by the system's name and the old app's storage.
(() => {
  const host = __HOST__;
  const invoke = (name, args, options) => globalThis.__TAURI_INTERNALS__.invoke(name, args, options);

  // How many requests the app hasn't answered: a window that closes waits for them.
  let open = 0;
  const call = async (name, args, options) => {
    open++;
    try {
      return await invoke(name, args, options);
    } catch (e) {
      // A command that fails answers with a string; the page expects an `Error`.
      throw new Error(String(e), { cause: e });
    } finally {
      open--;
    }
  };
  const tell = (name, args) => void call(name, args).catch((e) => console.warn(`${name} failed:`, e));

  /** Requests that go one after another, in the order the page made them. */
  const queue = () => {
    let last = Promise.resolve();
    return (name, args, options) => {
      const done = last.then(() => call(name, args, options));
      last = done.catch(() => {});
      return done;
    };
  };
  /** Changes to the disk. */
  const change = queue();
  const watch = queue();

  const listeners = {
    changed: new Set(),
    command: new Set(),
    closeRequested: new Set(),
    openFolder: new Set(),
  };
  const on = (event) => (fn) => {
    listeners[event].add(fn);
    return () => void listeners[event].delete(fn);
  };
  // Folders can arrive before the page listens (it first works out where it runs). They wait here.
  const folders = [];
  const onOpenFolder = (fn) => {
    const off = on('openFolder')(fn);
    for (const folder of folders.splice(0)) fn(folder);
    return off;
  };
  const send = (event, value) => {
    if (event === 'openFolder' && listeners.openFolder.size === 0) folders.push(value);
    if (event === 'closeRequested') {
      // A page that isn't up yet has nothing to save.
      if (listeners.closeRequested.size === 0) return void leave();
      tell('close_ack');
      return void typed().then(() => deliver(event, value));
    }
    deliver(event, value);
  };
  const deliver = (event, value) => {
    for (const fn of [...listeners[event]]) fn(value);
  };

  /**
   * Resolves once no more keys arrive. WebKit sends the page one key at a time, and a close from the Dock overtakes the
   * ones a busy page hasn't had yet: they would go to the question about unsaved notes instead of the note.
   */
  const typed = async () => {
    for (let wait = 0; wait < 40; wait++) {
      const before = keys;
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (keys === before) return;
    }
  };
  let keys = 0;
  for (const event of ['keydown', 'input']) addEventListener(event, () => keys++, true);

  /** One turn of the event loop, at once also in a hidden window. */
  const turn = () =>
    new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = resolve;
      port2.postMessage(null);
    });
  /** Lets the page write what it keeps on its way out (the session, copies of unsaved text), then lets the window go. */
  const leave = async () => {
    await call('confirm_close');
    dispatchEvent(new PageTransitionEvent('pagehide'));
    for (let quiet = 0; quiet < 5; quiet = open === 0 ? quiet + 1 : 0) await turn();
    tell('close_ready');
  };

  // What the Electron version kept in its own storage, once; anything this version saved already wins.
  if (!sessionStorage.getItem('puffinote.imported'))
    for (const [key, value] of Object.entries(host.imported))
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  sessionStorage.setItem('puffinote.imported', '1');

  const bytes = (answer) => new Uint8Array(answer);
  const decoder = new TextDecoder();

  // Called by the Rust side.
  Object.defineProperty(globalThis, '__puffinoteHost', { value: Object.freeze({ send }) });

  Object.defineProperty(globalThis, 'puffinoteNative', {
    value: Object.freeze({
      platform: host.platform,
      pickFolder: () => call('pick_folder'),
      folderGone: (path) => call('folder_gone', { path }),
      list: (dir) => call('list', { dir }),
      // The bytes come and go as they are, not as JSON (`read` and `write` in commands.rs).
      read: async (path) => {
        const answer = await call('read', { path });
        const start = 4 + new DataView(answer).getUint32(0, true);
        const about = JSON.parse(decoder.decode(new Uint8Array(answer, 4, start - 4)));
        return { ...about, bytes: bytes(answer).slice(start) };
      },
      write: (path, data, expected, force, create) => {
        const headers = { path: encodeURIComponent(path), force: String(force), create: String(create) };
        if (expected !== null) headers.expected = expected;
        // A copy: the save may wait its turn, and the page may change its own meanwhile.
        return change('write', data.slice(), { headers });
      },
      mkdir: (path) => change('mkdir', { path }),
      move: (from, to) => change('move_entry', { from, to }),
      trash: (path) => change('trash_entry', { path }),
      reveal: (path) => call('reveal', { path }),
      openExternal: (path) => call('open_external', { path }),
      // Elsewhere the page prints through the system's dialog, which can save a PDF.
      ...(host.platform === 'darwin' ? { savePdf: (html, name) => call('save_pdf', { html, name }) } : {}),
      fileUrl: (path) =>
        host.files + path.replace(/\\/g, '/').replace(/^\//, '').split('/').map(encodeURIComponent).join('/'),
      watch: (root) => void watch('watch_folder', { root }).catch((e) => console.warn('Watching failed:', e)),
      onChanged: on('changed'),
      onOpenFolder,
      setTitle: (title, dirty) => tell('set_title', { title, dirty }),
      setTitleBarHeight: (height) => tell('set_title_bar_height', { height }),
      setMenu: (items) => tell('set_menu', { items }),
      onCommand: on('command'),
      onCloseRequested: on('closeRequested'),
      confirmClose: () => void leave(),
      cancelClose: () => tell('cancel_close'),
    }),
  });

  // Links in notes open in the browser, and `close()` asks about unsaved notes first.
  globalThis.open = (url) => {
    tell('open_link', { url: String(url) });
    return null;
  };
  globalThis.close = () => tell('close_window');
  if (host.platform === 'darwin' && navigator.clipboard)
    navigator.clipboard.readText = () => call('clipboard_text');

  // The page opens its own menus; the web view's would offer to reload the page.
  addEventListener('contextmenu', (e) => e.preventDefault());

  // The page draws the title bar on macOS. Styles mark what drags the window (`--app-region: drag`) and the controls in
  // it that don't (`no-drag`). A double-click does what the system's own title bar does.
  addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.defaultPrevented || !(e.target instanceof Element)) return;
    if (getComputedStyle(e.target).getPropertyValue('--app-region').trim() !== 'drag') return;
    e.preventDefault();
    tell(e.detail === 2 ? 'title_bar_double_click' : 'drag_window');
  });
})();
