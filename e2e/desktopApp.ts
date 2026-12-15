// Drives the desktop app for the checks. The app is a native program around the system's web view, which
// Playwright can't attach to, so a debug build answers requests on its stdin (apps/desktop/src-tauri/src/checks.rs).
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const BINARY = fileURLToPath(
  new URL(
    `../apps/desktop/src-tauri/target/debug/puffinote${process.platform === 'win32' ? '.exe' : ''}`,
    import.meta.url,
  ),
);

/** What a headless run would have shown or done (`Log` in dialogs.rs). */
export interface HeadlessLog {
  readonly links: readonly string[];
  readonly dialogs: readonly {
    readonly message?: string;
    readonly detail?: string;
    readonly buttons?: readonly string[];
    readonly save?: string;
    readonly pick?: string;
  }[];
  readonly recent: readonly string[];
  readonly revealed: readonly string[];
  readonly opened: readonly string[];
  /** What the mouse did on the title bar: 'drag' or 'double-click'. */
  readonly title_bar: readonly string[];
}

export interface WindowInfo {
  readonly label: string;
  readonly title: string;
  readonly visible: boolean;
  /** The Markdown file a window edits on its own. */
  readonly file: string | null;
  /** x, y, width, height. */
  readonly place: readonly [number, number, number, number];
  /** The middle of the close button, from the window's top left (macOS only). */
  readonly lights: readonly [number, number] | null;
  readonly edited: boolean;
}

interface Waiting {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/** Keys without a character of their own: the key's number on the keyboard, and what macOS sends for it. */
const KEYS: Record<string, readonly [number, string]> = {
  Enter: [36, '\r'],
  Tab: [48, '\t'],
  Backspace: [51, '\u007f'],
  Escape: [53, '\u001b'],
  ArrowLeft: [123, ''],
  ArrowRight: [124, ''],
  ArrowDown: [125, ''],
  ArrowUp: [126, ''],
};
/** The numbers of letters and signs: menus go by the character, the page's shortcuts partly by these. */
const CODES: Record<string, number> = Object.fromEntries(
  [...'asdfhgzxcv']
    .map((c, i) => [c, i] as const)
    .concat([
      ['b', 11],
      ['q', 12],
      ['w', 13],
      ['e', 14],
      ['r', 15],
      ['y', 16],
      ['t', 17],
      ['o', 31],
      ['u', 32],
      ['i', 34],
      ['p', 35],
      ['l', 37],
      ['j', 38],
      ['k', 40],
      [',', 43],
      ['n', 45],
      ['m', 46],
      [' ', 49],
    ]),
);

/** A throwaway home, profile and place for notebooks, so no run meets the user's own. */
export class Sandbox {
  readonly folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'puffinote-e2e-')));
  readonly profile = path.join(this.folder, 'profile');
  readonly home = path.join(this.folder, 'home');
  readonly apps: DesktopApp[] = [];

  constructor() {
    mkdirSync(this.home);
  }

  at(...names: string[]): string {
    return path.join(this.folder, ...names);
  }

  start(...args: string[]): DesktopApp {
    const app = new DesktopApp(
      {
        ...process.env,
        HOME: this.home,
        CFFIXED_USER_HOME_DIR: this.home,
        PUFFINOTE_HEADLESS: '1',
        PUFFINOTE_NO_UPDATE_CHECK: '1',
      },
      [`--user-data-dir=${this.profile}`, ...args],
    );
    this.apps.push(app);
    return app;
  }

  /** Ends what still runs, and removes everything. */
  async clean(): Promise<void> {
    for (const app of this.apps) await app.end();
    const gone = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };
    rmSync(this.folder, gone);
    // WebKit keeps a profile's page storage in the user's own Library, named after the profile (`own_storage` in window.rs).
    if (process.platform !== 'darwin') return;
    const id = createHash('sha256').update(this.profile).digest('hex').slice(0, 32);
    const name = id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    rmSync(path.join(homedir(), 'Library/WebKit/puffinote/WebsiteDataStore', name), gone);
  }
}

export class DesktopApp {
  readonly process: ChildProcess;
  stderr = '';
  readonly exited: Promise<number | null>;
  readonly #waiting = new Map<number, Waiting>();
  #next = 1;

  constructor(env: NodeJS.ProcessEnv, args: readonly string[]) {
    this.process = spawn(BINARY, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.process.stderr!.on('data', (chunk: Buffer) => (this.stderr += chunk.toString()));
    // The app may be gone before it has read the last request.
    this.process.stdin!.on('error', () => undefined);
    createInterface({ input: this.process.stdout! }).on('line', (line) => {
      const reply = JSON.parse(line) as { id: number; value?: unknown; error?: string };
      const waiting = this.#waiting.get(reply.id);
      this.#waiting.delete(reply.id);
      if (reply.error !== undefined) waiting?.reject(new Error(reply.error));
      else waiting?.resolve(reply.value);
    });
    this.exited = new Promise((resolve) => {
      this.process.once('exit', (code) => {
        for (const w of this.#waiting.values())
          w.reject(new Error(`The app quit (${code}).\n${this.stderr}`));
        this.#waiting.clear();
        resolve(code);
      });
    });
  }

  get running(): boolean {
    return this.process.exitCode === null && this.process.signalCode === null;
  }

  /** Asks the app itself, or the page in the window called `window` (the oldest one without). */
  request(op: string, arg: unknown = null, window?: string): Promise<unknown> {
    if (!this.running) return Promise.reject(new Error(`The app has quit.\n${this.stderr}`));
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
      this.process.stdin!.write(`${JSON.stringify({ id, op, arg, window })}\n`);
    });
  }

  /** The page of a window, by label. */
  page(window?: string): DesktopPage {
    return new DesktopPage(this, window);
  }

  windows = () => this.request('windows') as Promise<WindowInfo[]>;
  log = () => this.request('log') as Promise<HeadlessLog>;
  menu = () => this.request('menu') as Promise<{ menu: string; items: string[] }[]>;
  loads = () => this.request('loads') as Promise<number>;
  /** Whether a command is ticked in the menu bar; null when it has no tick (yet). */
  checked = (command: string) => this.request('checked', command) as Promise<boolean | null>;
  /** Clicks a command in the menu bar; false when it isn't there or is off. */
  clickMenu = (command: string) => this.request('click', command) as Promise<boolean>;
  /** Answers the next dialog: a button's label, or a path for a picker. */
  answer = (answer: string | false) => this.request('answer', answer);
  /** Is anything of the app on the screen? */
  shown = () => this.request('shown') as Promise<boolean>;

  /** Ends the app without asking anything: it quits when its stdin closes. */
  async end(): Promise<void> {
    if (!this.running) return;
    this.process.stdin!.end();
    const gone = await Promise.race([
      this.exited.then(() => true),
      new Promise<false>((r) => setTimeout(() => r(false), 10_000)),
    ]);
    if (!gone) this.process.kill('SIGKILL');
    await this.exited;
  }
}

/** A page in a window of the app, driven with the system's own events. */
export class DesktopPage {
  readonly app: DesktopApp;
  readonly window: string | undefined;

  constructor(app: DesktopApp, window: string | undefined) {
    this.app = app;
    this.window = window;
  }

  request = (op: string, arg: unknown = null) => this.app.request(op, arg, this.window);

  /** Runs `fn` in the page with `arg`, waiting for a promise it returns. */
  async evaluate<A, R>(fn: (arg: A) => R | Promise<R>, arg?: A): Promise<R> {
    const slot = `check${Math.random().toString(36).slice(2)}`;
    await this.request(
      'eval',
      `globalThis.${slot} = null; Promise.resolve().then(() => (${fn.toString()})(${JSON.stringify(arg) ?? ''}))
        .then((value) => ({ value }), (e) => ({ error: String(e) })).then((r) => { globalThis.${slot} = r; }); true`,
    );
    for (;;) {
      const done = (await this.request('eval', `globalThis.${slot}`)) as { value: R; error?: string } | null;
      if (done?.error !== undefined) throw new Error(done.error);
      if (done) return done.value;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  text = () => this.evaluate(() => document.body.innerText);
  count = (selector: string) => this.evaluate((s) => document.querySelectorAll(s).length, selector);

  /** Where the middle of an element is. With `text`, the innermost one that says so. */
  async middle(selector: string, text: string | null = null): Promise<{ x: number; y: number }> {
    const place = await this.evaluate(
      ({ selector, text }) => {
        const found = [...document.querySelectorAll(selector)].filter(
          (e) => text === null || e.textContent.trim() === text,
        );
        const box = found.at(-1)?.getBoundingClientRect();
        return box?.width ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
      },
      { selector, text },
    );
    if (!place) throw new Error(`Nothing to click: ${selector} ${text ?? ''}`);
    return place;
  }

  async click(selector: string, text: string | null = null, count = 1): Promise<void> {
    await this.request('mouse', { ...(await this.middle(selector, text)), count });
  }

  /**
   * Types as the keyboard does, a key at a time, until the page has had them all: WebKit keeps keys in a queue, which
   * what a check asks the page next would overtake.
   */
  async type(text: string): Promise<void> {
    const before = await this.evaluate(() => {
      const page = globalThis as { checkKeys?: number };
      if (page.checkKeys === undefined) {
        page.checkKeys = 0;
        addEventListener('keydown', () => page.checkKeys!++, true);
      }
      return page.checkKeys;
    });
    for (const char of text) {
      if (char === '\n') await this.press('Enter');
      else await this.request('key', { code: CODES[char.toLowerCase()] ?? 0, text: char });
    }
    const had = () => this.request('eval', 'checkKeys') as Promise<number>;
    while ((await had()) < before + text.length) await new Promise((resolve) => setTimeout(resolve, 5));
  }

  /** Presses one key: `press('cmd+shift+z')`, `press('Enter')`. */
  async press(keys: string): Promise<void> {
    const parts = keys.split('+');
    const key = parts.pop()!;
    const [code, text] = KEYS[key] ?? [CODES[key] ?? 0, key];
    const mods = (key.startsWith('Arrow') ? [...parts, 'fn'] : parts).join('+');
    await this.request('key', {
      code,
      text: parts.includes('shift') ? text.toUpperCase() : text,
      plain: text,
      mods,
    });
  }

  /** Cut, Copy or Paste in the Edit menu, on the run's own clipboard (`clipboard` fills or reads it). */
  edit = (item: 'cut' | 'copy' | 'paste') => this.request('edit', item);
  clipboard = (content: { text?: string; html?: string; png?: string } | null = null) =>
    this.request('clipboard', content) as Promise<{
      text: string | null;
      html: string | null;
      pictures: number;
    }>;

  /** Types as an input method does: `marked` shows text that isn't settled yet, `insert` settles it. */
  compose = (step: { marked?: string; insert?: string }) => this.request('compose', step);
}
