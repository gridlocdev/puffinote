// Every test sits in a test.describe named after its docs/features.md heading, so the feature map test finds it.
import type { Page } from '@playwright/test';
import { editor, expect, openApp, openNote, openSettings, runCommand, test } from './fixtures.ts';

/** How the focused element shows it has the keyboard, or why it doesn't. */
async function focusCue(page: Page): Promise<{ readonly what: string; readonly cue: string } | null> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const what = `${el.tagName.toLowerCase()}.${String(el.className)}[${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 24) ?? ''}]`;
    const cs = getComputedStyle(el);
    if (cs.outlineStyle === 'auto') return { what, cue: 'the browser ring' };
    if (cs.outlineStyle === 'solid' && parseFloat(cs.outlineWidth) >= 2) return { what, cue: 'ring' };
    if (cs.boxShadow !== 'none') return { what, cue: 'shadow' };
    // A widget that draws focus from its own state: the item it points at, or its box.
    const active = el.getAttribute('aria-activedescendant');
    const item = active ? document.getElementById(active) : el.querySelector('[aria-selected="true"]');
    if (item) {
      const ics = getComputedStyle(item);
      if (ics.boxShadow !== 'none' || ics.backgroundColor !== 'rgba(0, 0, 0, 0)')
        return { what, cue: 'item' };
    }
    const box = el.parentElement && getComputedStyle(el.parentElement);
    if (box && box.boxShadow !== 'none') return { what, cue: 'box' };
    if (el.matches('.pn-input')) return { what, cue: 'caret' };
    return { what, cue: 'none' };
  });
}

/** Tabs through `steps` stops and lists every one with no app-drawn focus. */
async function unmarkedStops(page: Page, steps: number): Promise<string[]> {
  const bad: string[] = [];
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Tab');
    const r = await focusCue(page);
    if (r && (r.cue === 'none' || r.cue === 'the browser ring')) bad.push(`${r.what}: ${r.cue}`);
  }
  return bad;
}

test.describe('Two layouts', () => {
  test.beforeEach(async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`every stop Tab reaches draws the app's focus, never the browser's ring (${scheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const bad = await unmarkedStops(page, 30);
      await openNote(page, 'welcome');
      bad.push(...(await unmarkedStops(page, 30)));
      for (const name of ['Settings…', 'Keyboard Shortcuts', 'Rename…']) {
        await runCommand(page, name);
        bad.push(...(await unmarkedStops(page, 20)));
        await page.keyboard.press('Escape');
      }
      await page.getByRole('button', { name: 'Outline' }).click();
      bad.push(...(await unmarkedStops(page, 10)));
      expect(bad).toEqual([]);
    });
  }

  test('the arrow keys move the selection and the drawn focus together', async ({ page }) => {
    const tree = page.getByRole('tree', { name: 'Files' });
    await tree.getByRole('treeitem', { name: 'Empty.md' }).click({ modifiers: ['Alt'] });
    await expect(tree).toBeFocused();
    const accent = await tree.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--pn-accent'),
    );
    expect(accent).not.toBe('');
    const rowBg = (name: string) =>
      tree
        .getByRole('treeitem', { name })
        .evaluate((el) => getComputedStyle(el.querySelector('.pn-row') ?? el).backgroundColor);
    const before = await rowBg('Empty.md');
    await page.keyboard.press('ArrowDown');
    const next = tree.locator('[aria-selected="true"]');
    await expect(next).toHaveCount(1);
    await expect(tree.getByRole('treeitem', { name: 'Empty.md' })).toHaveAttribute('aria-selected', 'false');
    const name = (await next.getAttribute('aria-label')) ?? '';
    expect(await rowBg(name)).toBe(before);
    expect(await tree.getAttribute('aria-activedescendant')).toBe(await next.getAttribute('id'));

    // A panel list keeps one Tab stop, and the focus goes where the arrows move it.
    await openNote(page, 'welcome');
    await page.getByRole('button', { name: 'Outline' }).click();
    const items = page.getByRole('listbox', { name: 'Outline' }).getByRole('option');
    await expect(items).toHaveCount(2);
    await items.first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(1)).toBeFocused();
    await expect(items.nth(1)).toHaveAttribute('tabindex', '0');
    await expect(items.first()).toHaveAttribute('tabindex', '-1');
    await page.keyboard.press('Home');
    await expect(items.first()).toBeFocused();
    await expect(items.first()).toHaveAttribute('tabindex', '0');
  });

  test("⌘↵ presses a dialog's default button from any control, and does nothing while it is dimmed", async ({
    page,
  }) => {
    await openNote(page, 'welcome');
    await runCommand(page, 'Rename…');
    const rename = page.getByRole('dialog', { name: 'Rename' });
    await rename.getByRole('textbox').fill('');
    await expect(rename.getByRole('button', { name: 'Rename' })).toBeDisabled();
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(rename).toBeVisible();
    await rename.getByRole('textbox').fill('Hello');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(rename).toHaveCount(0);
    await expect(
      page.getByRole('tree', { name: 'Files' }).getByRole('treeitem', { name: 'Hello.md' }),
    ).toBeVisible();

    // A destructive question keeps its answer to a click: ⌘↵ neither deletes nor cancels.
    await runCommand(page, 'Delete Note…');
    const ask = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Move to Trash' }) });
    await expect(ask).toBeVisible();
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(ask).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(
      page.getByRole('tree', { name: 'Files' }).getByRole('treeitem', { name: 'Hello.md' }),
    ).toBeVisible();

    const settings = await openSettings(page);
    await settings.getByRole('combobox', { name: 'Layout' }).focus();
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(settings).toHaveCount(0);
  });

  test('closing a dialog gives the keyboard back to the item that had it', async ({ page }) => {
    const tree = page.getByRole('tree', { name: 'Files' });
    await tree.getByRole('treeitem', { name: 'Empty.md' }).click({ modifiers: ['Alt'] });
    await expect(tree).toBeFocused();
    await runCommand(page, 'Rename…');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(tree).toBeFocused();
    await expect(tree.getByRole('treeitem', { name: 'Empty.md' })).toHaveAttribute('aria-selected', 'true');

    // Focus pushed outside an open dialog comes back to it.
    await runCommand(page, 'Rename…');
    const name = page.getByRole('dialog').getByRole('textbox');
    await expect(name).toBeFocused();
    await tree.focus();
    await expect(name).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(tree).toBeFocused();

    await openNote(page, 'welcome');
    await expect(editor(page)).toBeFocused();
    await runCommand(page, 'Keyboard Shortcuts');
    await page.keyboard.press('Escape');
    await expect(editor(page)).toBeFocused();
  });

  test('with reduced motion, a menu opened from the keyboard takes the keyboard and Esc closes it', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const tree = page.getByRole('tree', { name: 'Files' });
    await tree.getByRole('treeitem', { name: 'Empty.md' }).click({ modifiers: ['Alt'] });
    await expect(tree).toBeFocused();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(tree).toBeFocused();
  });

  test('an empty Trash opens, says so, and gives the keyboard to Done, not the dimmed Empty Trash…', async ({
    page,
  }) => {
    await runCommand(page, 'Show Trash…');
    const dialog = page.getByRole('dialog', { name: 'Notebook Trash' });
    await expect(dialog.getByText('The notebook’s Trash is empty.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Empty Trash…' })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Done' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
  });
});
