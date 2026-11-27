// Desktop smoke test: the built Electron app starts headless on a throwaway profile, opens a copy of the
// fixture notebook named on the command line, and shows it. `just e2e-desktop` builds it first. The throwaway
// profile matters: the app reopens the notebooks its profile remembers, and it must never open the owner's.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '@playwright/test';
import { editor, expect, test, waitForApp, watchErrors } from './fixtures.ts';

const DESKTOP = fileURLToPath(new URL('../apps/desktop', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/basic', import.meta.url));

test.describe('Desktop, browser and NAS', () => {
  test('with no notebook, the desktop welcome screen fills the window, centred', async () => {
    const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'puffinote-e2e-')));
    const app = await electron.launch({
      cwd: DESKTOP,
      args: ['out/main.js', `--user-data-dir=${path.join(temp, 'profile')}`],
      env: { ...process.env, PUFFINOTE_HEADLESS: '1', PUFFINOTE_NO_UPDATE_CHECK: '1' },
    });
    try {
      const window = await app.firstWindow();
      await expect(window.getByRole('heading', { name: 'Puffinote' })).toBeVisible();
      const fit = await window.evaluate(() => {
        const shell = document.querySelector('.pn-shell')!.getBoundingClientRect();
        const main = document.querySelector('.pn-shell-main')!.getBoundingClientRect();
        const page = document.querySelector('.pw-welcome')!.getBoundingClientRect();
        return {
          gaps: [shell.right - main.right, shell.bottom - main.bottom],
          sides: [page.left, innerWidth - page.right],
          bottom: shell.bottom - innerHeight,
        };
      });
      expect(fit.gaps).toEqual([0, 0]);
      expect(Math.abs(fit.sides[0]! - fit.sides[1]!)).toBeLessThanOrEqual(1);
      expect(fit.bottom).toBeLessThanOrEqual(0);
    } finally {
      await app.close();
      rmSync(temp, { recursive: true, force: true });
    }
  });

  test('the desktop app opens a notebook named on the command line, on a throwaway profile', async () => {
    const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'puffinote-e2e-')));
    const profile = path.join(temp, 'profile');
    const notebook = path.join(temp, 'Notebook');
    cpSync(FIXTURE, notebook, { recursive: true });
    // Opened before: the state folder's .gitignore is there, so making it again conflicts, as it does on every
    // launch after the first.
    mkdirSync(path.join(notebook, '.puffinote'));
    writeFileSync(path.join(notebook, '.puffinote', '.gitignore'), 'session.json\n');
    const app = await electron.launch({
      cwd: DESKTOP,
      // The main script by name: '.' would also count as a folder to open.
      args: ['out/main.js', `--user-data-dir=${profile}`, notebook],
      env: { ...process.env, PUFFINOTE_HEADLESS: '1', PUFFINOTE_NO_UPDATE_CHECK: '1' },
    });
    let mainLog = '';
    app.process().stderr?.on('data', (chunk: Buffer) => (mainLog += chunk.toString()));
    try {
      expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(profile);
      const window = await app.firstWindow();
      const errors = watchErrors(window);
      await waitForApp(window);
      await expect(
        window.getByRole('tree', { name: 'Files' }).getByRole('treeitem', { name: 'Welcome.md' }),
      ).toBeVisible();
      expect(
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible())),
        'no window shows on the screen',
      ).toBe(false);
      expect(errors).toEqual([]);
      // Conflicts and missing files are normal results, not handler errors Electron prints to the terminal.
      expect(mainLog, 'the main process prints no handler errors').not.toContain('Error occurred in handler');
    } finally {
      await app.close();
      rmSync(temp, { recursive: true, force: true });
    }
  });

  test('the desktop app opens a Markdown file named on the command line in a window that edits only it', async () => {
    const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'puffinote-e2e-')));
    const profile = path.join(temp, 'profile');
    const folder = path.join(temp, 'Loose');
    mkdirSync(folder);
    const note = path.join(folder, 'Shopping.md');
    writeFileSync(note, '# Shopping\n');
    writeFileSync(path.join(folder, 'Other.md'), 'other\n');
    const app = await electron.launch({
      cwd: DESKTOP,
      args: ['out/main.js', `--user-data-dir=${profile}`, note],
      env: { ...process.env, PUFFINOTE_HEADLESS: '1', PUFFINOTE_NO_UPDATE_CHECK: '1' },
    });
    try {
      const window = await app.firstWindow();
      const errors = watchErrors(window);
      await waitForApp(window);
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
      await expect(window.getByRole('main').getByText('Shopping', { exact: true })).toBeVisible();
      // No file tree, no tabs: just the note.
      await expect(window.getByRole('tree', { name: 'Files' })).toHaveCount(0);
      await expect(window.getByRole('tablist', { name: 'Open notes' })).toHaveCount(0);
      await window.getByRole('main').getByText('Shopping', { exact: true }).click();
      await window.keyboard.press('ControlOrMeta+ArrowDown');
      await window.keyboard.type('Eggs');
      await window.keyboard.press('ControlOrMeta+KeyS');
      await expect.poll(() => readFileSync(note, 'utf8')).toBe('# Shopping\nEggs');
      await expect(editor(window)).toBeFocused();
      // Nothing else in the folder is touched, and Puffinote keeps no state beside the file.
      expect(readFileSync(path.join(folder, 'Other.md'), 'utf8')).toBe('other\n');
      expect(existsSync(path.join(folder, '.puffinote'))).toBe(false);
      expect(errors).toEqual([]);
      // ⌘W closes the window (there are no tabs to close).
      // The page goes while the key is still being pressed, so that press may report the page closed.
      await Promise.all([
        window.waitForEvent('close'),
        window.keyboard.press('ControlOrMeta+KeyW').catch(() => undefined),
      ]);
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
    } finally {
      await app.close();
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
