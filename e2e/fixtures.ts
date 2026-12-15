// Shared scenario setup. `seed('basic')` replaces .e2e-data with a copy of e2e/fixtures/basic, so each test
// starts from known notes and nothing one test writes leaks into the next. Every page runs on a clock that starts
// at NOW and keeps going; `page.clock.runFor(ms)` moves it on, which fires the autosave without waiting for it.
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { NOW, seedData } from './server.ts';

export { expect };
export { DATA, NOW, readData, readDataIfThere, seedData, writeData } from './server.ts';

export const test = base.extend<{ seed: (fixture: string) => void }>({
  page: async ({ page }, use) => {
    await page.clock.install({ time: NOW });
    await use(page);
  },
  // eslint-disable-next-line no-empty-pattern -- Playwright reads fixture names from this pattern.
  seed: async ({}, use) => {
    await use(seedData);
  },
});

/**
 * Open the app the way a user does and wait until it has drawn. The page loads before the app has opened the
 * notebook, and a key pressed sooner goes nowhere.
 */
export async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  await waitForApp(page);
}

/**
 * The shell has drawn the notebook: "Opening …" has its own `<main>`, but no status line. A phone may start on a
 * list, with no note and so no status line: its screen is the sign there.
 */
export async function waitForApp(page: Page): Promise<void> {
  await page.locator('main [role="status"], .pn-phone-screen').first().waitFor({ state: 'attached' });
}

/**
 * Failed requests the app expects and handles: its own files it reads before they exist, and a create-only
 * write of a .gitignore that is already there.
 */
const EXPECTED: readonly { status: number; method: string; url: RegExp }[] = [
  {
    status: 404,
    method: 'GET',
    url: /\/api\/file\?.*path=\.puffinote%2F(settings\.json|session\.json|cache%2Fsearch-index\.json)$/,
  },
  { status: 404, method: 'GET', url: /\/api\/list\?.*path=\.puffinote%2Ftrash$/ },
  { status: 412, method: 'PUT', url: /\/api\/file\?.*path=\.puffinote%2F(trash%2F|cache%2F)?\.gitignore$/ },
];

/**
 * Collect what went wrong on the page: uncaught errors, console errors and failed requests, by URL. The
 * browser's own "Failed to load resource" line names no URL, so the request is reported instead.
 */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  // A page saves what it has open as it goes. WebKit reports that request, cut short by the next page, in the
  // words it uses for other sites' files.
  const cutShort = /\.puffinote%2F(\.gitignore|session\.json) due to access control checks\.$/;
  page.on('pageerror', (error) => {
    if (!cutShort.test(error.message)) errors.push(error.message);
  });
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
      errors.push(message.text());
  });
  page.on('response', (response) => {
    const status = response.status();
    const method = response.request().method();
    const url = response.url();
    if (status >= 400 && !EXPECTED.some((e) => e.status === status && e.method === method && e.url.test(url)))
      errors.push(`${status} ${method} ${url}`);
  });
  return errors;
}

/** The ⌘K menu. Its options are looked up inside it, because list rows can be options too. */
export const commandMenu = (page: Page) => page.getByRole('dialog', { name: 'Command menu' });

/**
 * Run a command from ⌘K by its name. Type the way a person does: wait until focus is in the field, then use the
 * keyboard. `fill()` right after a field appears can land before the component has set itself up, and be lost.
 */
export async function runCommand(page: Page, name: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+KeyK');
  const menu = commandMenu(page);
  await expect(menu.getByRole('combobox')).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
}

/** Open a note with ⌘O by part of its name, as a user would; the caret lands in it. */
export async function openNote(page: Page, name: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+KeyO');
  const dialog = page.getByRole('dialog', { name: 'Quick Open' });
  await expect(dialog.getByRole('combobox')).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  // The note reads in the background, so the note in front may still be the last one: wait for its tab.
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tabs = page.getByRole('tablist', { name: 'Open notes' });
  if (await tabs.count()) {
    await expect(tabs.getByRole('tab', { name: new RegExp(escaped, 'i'), selected: true })).toBeVisible();
  }
  await expect(editor(page)).toBeFocused();
}

/** The editor's input. It is a hidden field at the caret, so check focus, not visibility. */
export const editor = (page: Page) => page.getByRole('textbox', { name: 'Markdown editor' });

/** Autosave waits a second after the last edit (PRD §5); run the page clock past it. */
export async function letAutosave(page: Page): Promise<void> {
  await page.clock.runFor(1500);
}

/** The Settings dialog, with `tab` selected. */
export async function openSettings(page: Page, tab: 'Preferences' | 'This Notebook' = 'Preferences') {
  await runCommand(page, 'Settings…');
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('tab', { name: tab }).click();
  return dialog;
}

/** How long a finger rests for a long press, past the app's 500 ms. */
const HOLD_MS = 700;

interface Point {
  readonly x: number;
  readonly y: number;
}

type Finger = (type: 'start' | 'move' | 'end', at: Point) => Promise<unknown>;

/** A finger on the page: Chromium's own touch input, so the page sees the events a phone sends. */
async function finger(page: Page): Promise<Finger> {
  if (page.context().browser()?.browserType().name() !== 'chromium') return scriptedFinger(page);
  const cdp = await page.context().newCDPSession(page);
  const types = { start: 'touchStart', move: 'touchMove', end: 'touchEnd' } as const;
  return (type, at) =>
    cdp.send('Input.dispatchTouchEvent', { type: types[type], touchPoints: type === 'end' ? [] : [at] });
}

/**
 * Playwright can only tap in WebKit, so there a finger is made of the events themselves. As in a browser, every
 * event of one touch goes to the element the finger landed on.
 */
function scriptedFinger(page: Page): Finger {
  return (type, at) =>
    page.evaluate(
      ([type, { x, y }]) => {
        const held = window as unknown as { fingerOn?: Element | null };
        if (type === 'start') held.fingerOn = document.elementFromPoint(x, y);
        const target = held.fingerOn;
        if (!target) return;
        const init = { bubbles: true, cancelable: true, clientX: x, clientY: y };
        const pointer = { start: 'pointerdown', move: 'pointermove', end: 'pointerup' }[type];
        target.dispatchEvent(
          new PointerEvent(pointer, { ...init, pointerId: 1, pointerType: 'touch', isPrimary: true }),
        );
        const touch = new Event(`touch${type}`, { bubbles: true, cancelable: true });
        const touches = type === 'end' ? [] : [{ identifier: 1, target, clientX: x, clientY: y }];
        target.dispatchEvent(Object.assign(touch, { touches }));
      },
      [type, at] as const,
    );
}

/** A finger swiped from one point to another, quickly, as a person flicks. */
export async function swipe(page: Page, from: Point, to: Point): Promise<void> {
  const send = await finger(page);
  await send('start', from);
  for (let i = 1; i <= 8; i++)
    await send('move', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 });
  await send('end', to);
}

/** Hold a finger on `target`, then lift it: a long press, on a page with a touch screen. */
export async function hold(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox();
  if (!box) throw new Error('nothing to hold');
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const send = await finger(page);
  await send('start', point);
  await page.clock.runFor(HOLD_MS);
  await send('end', point);
}
