// Setup shared by the desktop scenarios: each test gets a throwaway home, profile and notebook (`box`).
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test as base } from '@playwright/test';
import { type DesktopApp, type DesktopPage, Sandbox } from './desktopApp.ts';

export { expect };

export const FIXTURES = fileURLToPath(new URL('./fixtures', import.meta.url));

export const test = base.extend<{ box: Sandbox }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads fixture names from this pattern.
  box: async ({}, use) => {
    const box = new Sandbox();
    await use(box);
    await box.clean();
  },
});

/** A copy of the made-up notebook, with what `settings` says in its settings file. */
export function notebookIn(box: Sandbox, settings: object | null = null): string {
  const notebook = box.at('Notebook');
  cpSync(path.join(FIXTURES, 'basic'), notebook, { recursive: true });
  if (settings) {
    mkdirSync(path.join(notebook, '.puffinote'));
    writeFileSync(path.join(notebook, '.puffinote', 'settings.json'), JSON.stringify(settings));
  }
  return notebook;
}

/** The app with the notebook open, once it has drawn it. */
export async function openNotebook(
  box: Sandbox,
  settings: object | null = null,
): Promise<[DesktopApp, DesktopPage, string]> {
  const notebook = notebookIn(box, settings);
  const app = box.start(notebook);
  const page = app.page();
  await ready(page);
  return [app, page, notebook];
}

export const ready = (page: DesktopPage) =>
  expect.poll(() => page.count('main [role="status"]')).toBeGreaterThan(0);

export async function openNote(page: DesktopPage, name: string): Promise<void> {
  await page.click('[role="treeitem"] *', name);
  await expect.poll(() => page.evaluate(() => document.activeElement?.className ?? '')).toContain('pn-input');
}

/** The name of the dialog that is open, or null. */
export const dialog = (page: DesktopPage) =>
  page.evaluate(() => document.querySelector('[role="dialog"]')?.getAttribute('aria-label') ?? null);
