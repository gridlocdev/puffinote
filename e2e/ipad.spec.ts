// An iPad: a touch screen wider than a phone, so the window keeps its layout (PRD §6.5). An iPad mini upright is
// 744 × 1133 and an iPad 820 × 1180; on its side each swaps the two. Every test sits in a test.describe named
// after its docs/features.md heading, so the feature map test finds it.
import type { Page } from '@playwright/test';
import { editor, expect, hold, openApp, openSettings, test } from './fixtures.ts';

const MINI = { width: 744, height: 1133 };
const IPAD = { width: 820, height: 1180 };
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

  test('the layout keeps clear of the status bar and the home indicator', async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 24, bottom: 20 } });
    const rail = page.getByRole('navigation', { name: 'Panels' });
    await expect.poll(async () => (await rail.boundingBox())!.y).toBeGreaterThanOrEqual(24);
    const shell = (await page.locator('.pn-shell').boundingBox())!;
    const settings = (await rail.getByRole('button', { name: 'Settings' }).boundingBox())!;
    expect(settings.y + settings.height).toBeLessThanOrEqual(shell.y + shell.height - 20);
  });
});
