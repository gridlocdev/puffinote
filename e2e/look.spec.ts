import type { Page } from '@playwright/test';
import { editor, expect, openApp, openNote, openSettings, test } from './fixtures.ts';

/** The tabs picked with ⌘-click (the strip marks them while more than one is picked). */
const multi = (page: Page) => page.getByRole('tab').and(page.locator('[data-selected="true"]'));

test.describe('Two layouts', () => {
  test.beforeEach(async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
  });

  test('the icon rail layout looks right in light and dark', async ({ page }) => {
    await openNote(page, 'welcome');
    await expect(page).toHaveScreenshot('rail-light.png');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page).toHaveScreenshot('rail-dark.png');
  });

  test('the Library layout shows folders, a list of notes and one note', async ({ page }) => {
    const settings = await openSettings(page);
    await settings.getByRole('combobox', { name: 'Layout' }).selectOption({ label: 'Library and note list' });
    await settings.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('navigation', { name: 'Library' })).toBeVisible();
    await openNote(page, 'welcome');
    await expect(page).toHaveScreenshot('library-light.png');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page).toHaveScreenshot('library-dark.png');
  });

  test("selects show the app's chevron with room for it, and checkboxes take the accent, in light and dark", async ({
    page,
  }) => {
    const settings = await openSettings(page);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const select = await settings.getByRole('combobox', { name: 'Layout' }).evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          appearance: cs.appearance,
          padRight: parseFloat(cs.paddingRight),
          chevron: cs.backgroundImage,
        };
      });
      expect(select.appearance).toBe('none');
      expect(select.chevron).toContain('svg');
      // The chevron is 14px wide, 10px in from the right edge; the text stops before it.
      expect(select.padRight).toBeGreaterThan(24);
      const accent = await settings
        .getByRole('checkbox')
        .first()
        .evaluate((el) => getComputedStyle(el).accentColor);
      expect(accent).not.toBe('auto');
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe(scheme);
    }
  });

  test('⌘-click selects several tabs: a drag moves them together and ⌘W closes them all', async ({
    page,
  }) => {
    for (const name of ['welcome', 'empty', 'café', 'packing']) await openNote(page, name);
    const tabs = page.getByRole('tablist', { name: 'Open notes' }).getByRole('tab');
    const names = () => tabs.evaluateAll((els) => els.map((el) => el.getAttribute('title')));
    await expect(tabs).toHaveCount(4);
    const before = await names();
    // The last opened is in front; ⌘-click the first two.
    await tabs.nth(0).click({ modifiers: ['ControlOrMeta'] });
    await tabs.nth(1).click({ modifiers: ['ControlOrMeta'] });
    await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true');
    await expect(multi(page)).toHaveCount(3);
    // Drag the first selected tab past the third: the three selected land together after it.
    const from = (await tabs.nth(0).boundingBox())!;
    const to = (await tabs.nth(2).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width * 0.8, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(names).toEqual([before[2], before[0], before[1], before[3]]);
    await page.keyboard.press('ControlOrMeta+KeyW');
    await expect(tabs).toHaveCount(1);
    await expect(tabs.first()).toHaveAttribute('title', before[2]!);
  });

  test('a right-click outside the selected tabs leaves only the tab in front selected', async ({ page }) => {
    for (const name of ['welcome', 'empty', 'café']) await openNote(page, name);
    const tabs = page.getByRole('tablist', { name: 'Open notes' }).getByRole('tab');
    await expect(tabs).toHaveCount(3);
    await tabs.nth(0).click({ modifiers: ['ControlOrMeta'] });
    await expect(multi(page)).toHaveCount(2);
    await tabs.nth(1).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Close Tab' })).toBeVisible();
    await expect(multi(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+KeyW');
    await expect(tabs).toHaveCount(2);
  });

  test('a cancelled tab drag puts nothing down', async ({ page }) => {
    for (const name of ['welcome', 'empty', 'café']) await openNote(page, name);
    const tabs = page.getByRole('tablist', { name: 'Open notes' }).getByRole('tab');
    await expect(tabs).toHaveCount(3);
    const names = () => tabs.evaluateAll((els) => els.map((el) => el.getAttribute('title')));
    const before = await names();
    const from = (await tabs.nth(0).boundingBox())!;
    const to = (await tabs.nth(2).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width * 0.8, to.y + to.height / 2, { steps: 8 });
    await expect(page.locator('.pn-drag-ghost')).toBeVisible();
    await page.locator('.pn-tabs').dispatchEvent('pointercancel');
    await expect(page.locator('.pn-drag-ghost')).toHaveCount(0);
    await page.mouse.up();
    expect(await names()).toEqual(before);
  });

  test('⇧⌘T brings back the tab closed last, in its place', async ({ page }) => {
    await openNote(page, 'welcome');
    await openNote(page, 'empty');
    const tabs = page.getByRole('tablist', { name: 'Open notes' }).getByRole('tab');
    await expect(tabs).toHaveCount(2);
    await tabs.first().click();
    await page.keyboard.press('ControlOrMeta+KeyW');
    await expect(tabs).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+Shift+KeyT');
    await expect(tabs).toHaveCount(2);
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.first()).toContainText('Welcome');
  });

  test('a reopened tab is scrolled into view in a strip too narrow for every tab', async ({ page }) => {
    for (const name of ['welcome', 'empty', 'café', 'packing']) await openNote(page, name);
    const strip = page.locator('.pn-tabs-scroll');
    // Room for about two tabs, as in a narrow window with many notes open.
    await strip.evaluate((el) => (el.style.flex = '0 0 200px'));
    const tabs = page.getByRole('tablist', { name: 'Open notes' }).getByRole('tab');
    await expect.poll(() => strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await tabs.first().click();
    await page.keyboard.press('ControlOrMeta+KeyW');
    // Scroll to the far end, away from where the closed tab was.
    await strip.evaluate((el) => (el.scrollLeft = el.scrollWidth));
    await expect(tabs.first()).not.toBeInViewport({ ratio: 1 });
    await page.keyboard.press('ControlOrMeta+Shift+KeyT');
    await expect(tabs.first()).toContainText('Welcome');
    await expect(tabs.first()).toBeInViewport({ ratio: 1 });
  });

  test('the window keys in Keyboard Shortcuts each do what the table says', async ({ page }) => {
    const tree = page.getByRole('tree', { name: 'Files' });
    await openNote(page, 'welcome');
    await openNote(page, 'empty');
    // ⇧⌘[ / ⇧⌘] step through the tabs.
    await page.keyboard.press('ControlOrMeta+Shift+BracketLeft');
    await expect(page.getByRole('tab', { name: /Welcome/, selected: true })).toBeVisible();
    // The keyboard goes to the note shown, as a click on its tab does.
    await expect(editor(page)).toBeFocused();
    await page.keyboard.press('ControlOrMeta+Shift+BracketRight');
    await expect(page.getByRole('tab', { name: /Empty/, selected: true })).toBeVisible();
    // ⌘F opens Find in the note with the caret in its box; Esc goes back to the note.
    await page.keyboard.press('ControlOrMeta+KeyF');
    await expect(page.getByRole('textbox', { name: 'Find in note' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(editor(page)).toBeFocused();
    // ⌥⌘S puts the keyboard in the file tree, ⌥⌘E back in the note.
    await page.keyboard.press('Alt+ControlOrMeta+KeyS');
    await expect(tree).toBeFocused();
    await expect(tree.getByRole('treeitem', { name: 'Empty.md' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Alt+ControlOrMeta+KeyE');
    await expect(editor(page)).toBeFocused();
    // ⌘\ hides the sidebar and shows it again.
    await page.keyboard.press('ControlOrMeta+Backslash');
    await expect(tree).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Backslash');
    await expect(tree).toBeVisible();
    // ⇧⌘N asks for a new folder's name; ⌘, opens Settings.
    await page.keyboard.press('ControlOrMeta+Shift+KeyN');
    const folder = page.getByRole('dialog', { name: 'New Folder' });
    await expect(folder).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(folder).toBeHidden();
    await page.keyboard.press('ControlOrMeta+Comma');
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  });

  test('two fingers swiped sideways on a trackpad hide the sidebar and bring it back', async ({ page }) => {
    await openNote(page, 'welcome');
    const tree = page.getByRole('tree', { name: 'Files' });
    await expect(tree).toBeVisible();
    const note = (await page.getByRole('main').boundingBox())!;
    await page.mouse.move(note.x + note.width / 2, note.y + note.height / 2);
    // Fingers moving left: the wheel's deltaX grows. One gesture, momentum and all, does one thing.
    for (let i = 0; i < 12; i++) await page.mouse.wheel(30, 0);
    await expect(tree).toHaveCount(0);
    await page.waitForTimeout(400);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(-30, 0);
    await expect(tree).toBeVisible();
    // Scrolling down the note is not a swipe.
    await page.waitForTimeout(400);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(10, 60);
    await expect(tree).toBeVisible();
  });

  test('the window holds the whole shell, with nothing below the bottom edge', async ({ page }) => {
    await openNote(page, 'welcome');
    const fits = await page.evaluate(() => {
      const shell = document.querySelector('.pn-shell')!.getBoundingClientRect();
      return { bottom: shell.bottom, height: innerHeight, scroll: document.documentElement.scrollHeight };
    });
    expect(fits.bottom).toBeLessThanOrEqual(fits.height);
    expect(fits.scroll).toBeLessThanOrEqual(fits.height);
    await expect(page.getByRole('button', { name: 'Settings' }).first()).toBeInViewport({ ratio: 1 });
  });

  test('a window as narrow as a phone shows the phone’s screens, and a wider one the layout again', async ({
    page,
  }) => {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 375, height: 700 });
    await expect(page.getByRole('navigation', { name: 'Panels' })).toBeHidden();
    await page.getByRole('listbox').getByRole('option').filter({ hasText: 'Welcome' }).click();
    // A window with a keyboard: the caret goes into the note at once.
    await expect(editor(page)).toBeFocused();
    await expect(page.getByRole('button', { name: 'Note Actions' })).toBeVisible();
    await page.setViewportSize(size);
    await expect(page.getByRole('navigation', { name: 'Panels' })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Welcome/ })).toBeVisible();
  });
});
