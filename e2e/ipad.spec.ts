// An iPad: a touch screen wider than a phone, so the window keeps its layout (PRD §6.5). An iPad mini upright is
// 744 × 1133 and an iPad 820 × 1180; on its side each swaps the two. Every test sits in a test.describe named
// after its docs/features.md heading, so the feature map test finds it.
import type { Page } from '@playwright/test';
import { editor, expect, hold, openApp, openSettings, swipe, test } from './fixtures.ts';

const MINI = { width: 744, height: 1133 };
const IPAD = { width: 820, height: 1180 };
/** A 13-inch iPad upright: wide enough for the sidebar and a note side by side. */
const IPAD_13 = { width: 1032, height: 1376 };
const sideways = (size: { width: number; height: number }) => ({ width: size.height, height: size.width });

test.use({ viewport: MINI, hasTouch: true, isMobile: true });

const files = (page: Page) => page.getByRole('tree', { name: 'Files' });
const sidebarButton = (page: Page) => page.getByRole('button', { name: 'Toggle Sidebar' });

test.describe('On an iPad', () => {
  test.beforeEach(async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
  });

  test('a note picked upright gets the whole width, and the sidebar is back on its side', async ({
    page,
  }) => {
    await expect(page.getByRole('navigation', { name: 'Panels' })).toBeVisible();
    await files(page)
      .getByRole('treeitem', { name: /^Welcome/ })
      .tap();
    await expect(editor(page)).not.toBeFocused();
    await expect(files(page)).toBeHidden();
    const main = page.getByRole('main');
    expect((await main.boundingBox())!.width).toBeGreaterThan(600);

    // Back (the swipe from the left edge in the iOS app) brings it back.
    await page.goBack();
    await expect(files(page)).toBeVisible();
    await expect(editor(page)).toBeAttached();

    // So does the rail's sidebar button, and the next note picked tucks it away again.
    await files(page)
      .getByRole('treeitem', { name: /^Empty/ })
      .tap();
    await expect(files(page)).toBeHidden();
    await sidebarButton(page).tap();
    await expect(files(page)).toBeVisible();
    await files(page)
      .getByRole('treeitem', { name: /^Welcome/ })
      .tap();
    await expect(files(page)).toBeHidden();

    // On its side there is room for both, and upright again the note has the width back.
    await page.setViewportSize(sideways(MINI));
    await expect(files(page)).toBeVisible();
    await page.setViewportSize(MINI);
    await expect(files(page)).toBeHidden();
  });

  test('a swipe left across the sidebar or the note hides it, and one right across the note, the rail or from the left edge brings it back', async ({
    page,
  }) => {
    await page.setViewportSize(IPAD_13);
    const tree = files(page);
    await tree.getByRole('treeitem', { name: /^Welcome/ }).tap();
    await expect(tree).toBeVisible();
    const box = (await tree.boundingBox())!;
    const y = box.y + 300;
    await swipe(page, { x: box.x + box.width - 20, y }, { x: box.x + 20, y });
    await expect(tree).toBeHidden();
    await expect(editor(page)).toBeAttached();
    // A finger from the screen's edge, past the rail.
    await swipe(page, { x: 4, y }, { x: 200, y });
    await expect(tree).toBeVisible();
    // A scroll that drifts sideways is not a swipe.
    await swipe(page, { x: box.x + box.width - 20, y }, { x: box.x + box.width - 80, y: y + 200 });
    await expect(tree).toBeVisible();
    // Across the note, as Bear has it: left hides, right brings it back.
    const note = (await page.locator('.pn-editor').boundingBox())!;
    await swipe(page, { x: note.x + 400, y }, { x: note.x + 100, y });
    await expect(tree).toBeHidden();
    // Hiding it with a finger leaves the keyboard down.
    await expect(editor(page)).not.toBeFocused();
    await swipe(page, { x: note.x + 100, y }, { x: note.x + 400, y });
    await expect(tree).toBeVisible();

    // Upright on a smaller iPad the picked note tucks it away, and the edge is Back's; across the rail brings it
    // back, and a swipe left tucks it again for Back to undo.
    await page.setViewportSize(MINI);
    await tree.getByRole('treeitem', { name: /^Empty/ }).tap();
    await expect(tree).toBeHidden();
    const rail = (await page.getByRole('navigation', { name: 'Panels' }).boundingBox())!;
    await swipe(page, { x: rail.x + 10, y }, { x: rail.x + 200, y });
    await expect(tree).toBeVisible();
    await swipe(page, { x: box.x + box.width - 20, y }, { x: box.x + 20, y });
    await expect(tree).toBeHidden();
    await swipe(page, { x: 300, y }, { x: 600, y });
    await expect(tree).toBeVisible();
    await swipe(page, { x: 600, y }, { x: 300, y });
    await expect(tree).toBeHidden();
    await page.goBack();
    await expect(tree).toBeVisible();
  });

  test('the Library layout tucks its folders and list away for a note, and Back or the path bar brings them back', async ({
    page,
  }) => {
    await page.setViewportSize(IPAD);
    const settings = await openSettings(page);
    await settings.getByRole('combobox', { name: 'Layout' }).selectOption({ label: 'Library and note list' });
    await settings.getByRole('button', { name: 'Done' }).tap();
    const list = page.getByRole('listbox');
    await list.getByRole('option').filter({ hasText: 'Welcome' }).tap();
    await expect(list).toBeHidden();
    await page.goBack();
    await expect(list).toBeVisible();
    await list.getByRole('option').filter({ hasText: 'Welcome' }).tap();
    await expect(list).toBeHidden();
    await page.getByRole('main').getByRole('button', { name: 'Toggle Sidebar' }).tap();
    await expect(list).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Library' })).toBeVisible();
    await page.setViewportSize(sideways(IPAD));
    await list.getByRole('option').filter({ hasText: 'Empty' }).tap();
    await expect(list).toBeVisible();
  });

  test('the keyboard bar takes the status bar’s place, and a long-pressed menu marks no item', async ({
    page,
  }) => {
    await files(page)
      .getByRole('treeitem', { name: /^Welcome/ })
      .tap();
    await page.getByRole('main').getByText('A quote to end on.').tap();
    await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible();
    await expect(page.locator('.pn-status')).toHaveCSS('height', '0px');
    await expect(page.getByRole('group', { name: 'View' })).toBeHidden();

    await sidebarButton(page).tap();
    await hold(page, files(page).getByRole('treeitem', { name: /^Empty/ }));
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: /Rename/ })).toBeVisible();
    await expect(menu.locator('.pn-menu-current')).toHaveCount(0);
  });

  test('a menu open when the iPad turns closes, and the command menu and note actions have buttons', async ({
    page,
  }) => {
    await hold(page, files(page).getByRole('treeitem', { name: /^Empty/ }));
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await page.setViewportSize(sideways(MINI));
    await expect(menu).toBeHidden();

    // No keyboard, so no ⌘K: the rail has a button for the command menu.
    await page.getByRole('navigation', { name: 'Panels' }).getByRole('button', { name: 'Commands' }).tap();
    await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible();
    await page.goBack();

    // The Library layout's path bar has the note's actions, without a tab to pin.
    const settings = await openSettings(page);
    await settings.getByRole('combobox', { name: 'Layout' }).selectOption({ label: 'Library and note list' });
    await settings.getByRole('button', { name: 'Done' }).tap();
    await page.getByRole('listbox').getByRole('option').filter({ hasText: 'Welcome' }).tap();
    await page.getByRole('main').getByRole('button', { name: 'Note Actions' }).tap();
    await expect(menu.getByRole('menuitem', { name: /Rename/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Pin Tab/ })).toHaveCount(0);
    // Opened at the window's right edge, the menu moves in to stay on screen.
    const box = (await menu.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  });

  // Only Chromium can be given a status bar to keep clear of.
  const insets = { tag: '@safe-area' };
  test('the layout keeps clear of the status bar and the home indicator', insets, async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 24, bottom: 20 } });
    const rail = page.getByRole('navigation', { name: 'Panels' });
    await expect.poll(async () => (await rail.boundingBox())!.y).toBeGreaterThanOrEqual(24);
    const shell = (await page.locator('.pn-shell').boundingBox())!;
    const settings = (await rail.getByRole('button', { name: 'Settings' }).boundingBox())!;
    expect(settings.y + settings.height).toBeLessThanOrEqual(shell.y + shell.height - 20);
  });

  test('a tap in the note puts the Format sheet away, and with little room the bar is one row of every format button', async ({
    page,
  }) => {
    await page.setViewportSize(sideways(MINI));
    await files(page)
      .getByRole('treeitem', { name: /^Welcome/ })
      .tap();
    const line = page.getByRole('main').getByText(/for the browser tests/);
    await line.tap();
    const bar = page.getByRole('toolbar', { name: 'Formatting' });
    await bar.getByRole('button', { name: 'Format' }).tap();
    const sheet = page.getByRole('region', { name: 'Format' });
    await expect(sheet).toBeVisible();
    // The keyboard comes back for the note, so the sheet goes.
    await line.tap();
    await expect(editor(page)).toBeFocused();
    await expect(sheet).toBeHidden();
    await expect(bar.getByRole('button', { name: 'Format' })).toBeVisible();

    // The keyboard leaves under 420 px: one row holds every button, so nothing covers the note.
    await page.setViewportSize({ width: MINI.height, height: 380 });
    await expect(bar.getByRole('button', { name: 'Format' })).toHaveCount(0);
    await expect(bar.getByRole('button', { name: 'Body' })).toHaveAttribute('aria-pressed', 'true');
    await bar.getByRole('button', { name: 'Subheading' }).tap();
    await expect(bar.getByRole('button', { name: 'Subheading' })).toHaveAttribute('aria-pressed', 'true');
    await expect(editor(page)).toBeFocused();
    await expect(bar.getByRole('button', { name: 'Bold' })).toBeAttached();
    expect((await bar.boundingBox())!.height).toBeLessThan(60);
    // The tabs make way for the note while typing.
    await expect(page.getByRole('tablist')).toBeHidden();
    // Lines typed past the bottom scroll the note, and the caret stays above the bar.
    await page.keyboard.press('End');
    for (let i = 0; i < 20; i++) await page.keyboard.press('Enter');
    await page.keyboard.type('Typed above the bar');
    const typed = page.getByRole('main').getByText('Typed above the bar');
    await expect(typed).toBeVisible();
    expect(await page.locator('.pn-scroller').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    const caret = (await page.locator('.pn-shell-main .pn-caret').boundingBox())!;
    expect(caret.y + caret.height).toBeLessThanOrEqual((await bar.boundingBox())!.y);
    await bar.getByRole('button', { name: 'Hide Keyboard' }).tap();
    await expect(editor(page)).not.toBeFocused();
    await expect(bar).toBeHidden();
    await expect(page.getByRole('tablist')).toBeVisible();
  });

  test('the keyboard rising keeps the caret’s line in view above the bar', async ({ page }) => {
    await page.setViewportSize(sideways(MINI));
    await files(page)
      .getByRole('treeitem', { name: /^Welcome/ })
      .tap();
    await page
      .getByRole('main')
      .getByText(/for the browser tests/)
      .tap();
    await page.keyboard.press('End');
    for (let i = 0; i < 12; i++) await page.keyboard.press('Enter');
    await page.keyboard.type('A line low in the note');
    const caret = page.locator('.pn-shell-main .pn-caret');
    expect((await caret.boundingBox())!.y).toBeGreaterThan(400);
    // The keyboard rises over the bottom of the screen, under where the caret was.
    await page.setViewportSize({ width: MINI.height, height: 380 });
    const bar = page.getByRole('toolbar', { name: 'Formatting' });
    await expect(bar.getByRole('button', { name: 'Bold' })).toBeAttached();
    await expect(async () => {
      const box = (await caret.boundingBox())!;
      const scroller = (await page.locator('.pn-scroller').boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(scroller.y);
      expect(box.y + box.height).toBeLessThanOrEqual((await bar.boundingBox())!.y);
    }).toPass({ timeout: 2000 });
  });

  test('a finger dragged along the tabs leaves the sidebar alone', async ({ page }) => {
    await page.setViewportSize(IPAD_13);
    const tree = files(page);
    await tree.getByRole('treeitem', { name: /^Welcome/ }).tap();
    await tree.getByRole('treeitem', { name: /^Empty/ }).tap();
    const tabs = page.getByRole('tablist', { name: 'Open notes' }).getByRole('tab');
    // A tab drags to a new place in the strip, so neither way is a swipe for the sidebar.
    const from = (await tabs.nth(1).boundingBox())!;
    const y = from.y + from.height / 2;
    await swipe(page, { x: from.x + from.width / 2, y }, { x: from.x - 150, y });
    await expect(tree).toBeVisible();
    await page.getByRole('button', { name: 'Toggle Sidebar' }).tap();
    await expect(tree).toBeHidden();
    const first = (await tabs.nth(0).boundingBox())!;
    await swipe(page, { x: first.x + first.width / 2, y }, { x: first.x + first.width / 2 + 150, y });
    await expect(tree).toBeHidden();
  });

  test('a finger on the caret or the selection moves it and leaves the sidebar alone', async ({ page }) => {
    await page.setViewportSize(IPAD_13);
    const tree = files(page);
    await tree.getByRole('treeitem', { name: /^Welcome/ }).tap();
    await page
      .getByRole('main')
      .getByText(/for the browser tests/)
      .tap();
    await expect(editor(page)).toBeFocused();
    const caret = (await page.locator('.pn-shell-main .pn-caret').boundingBox())!;
    const y = caret.y + caret.height / 2;
    await swipe(page, { x: caret.x, y }, { x: caret.x - 200, y });
    await expect(tree).toBeVisible();

    // A selection: a finger on it drags its ends.
    await page.keyboard.press('Shift+End');
    const rect = (await page.locator('.pn-shell-main .pn-selection-rect').first().boundingBox())!;
    const ry = rect.y + rect.height / 2;
    await swipe(page, { x: rect.x + rect.width - 10, y: ry }, { x: rect.x + rect.width - 210, y: ry });
    await expect(tree).toBeVisible();

    // Away from both, a swipe across the note still hides the sidebar.
    const note = (await page.locator('.pn-editor').boundingBox())!;
    const far = note.y + note.height - 100;
    await swipe(page, { x: note.x + 400, y: far }, { x: note.x + 100, y: far });
    await expect(tree).toBeHidden();
  });
});
