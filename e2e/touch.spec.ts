// A phone: a 390 px touch screen, as an iPhone shows the app (PRD §6.5). Every test sits in a test.describe
// named after its docs/features.md heading, so the feature map test finds it.
import type { Page } from '@playwright/test';
import { editor, expect, openApp, test } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** How long a finger rests for a long press, past the app's 500 ms. */
const HOLD_MS = 700;

/** Hold a finger on `name`'s tab, then lift it. */
async function holdTab(page: Page, name: string): Promise<void> {
  const box = await page.getByRole('tab', { name }).boundingBox();
  if (!box) throw new Error(`no ${name} tab`);
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.clock.runFor(HOLD_MS);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const files = (page: Page) => page.getByRole('tree');
const menu = (page: Page) => page.getByRole('menu');

test.describe('On a phone', () => {
  test.beforeEach(async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
  });

  test('the panel is a drawer that a note puts away and Back closes', async ({ page }) => {
    await expect(files(page)).toBeVisible();
    await files(page).getByText('Welcome').tap();
    await expect(page.getByRole('tab', { name: /Welcome/, selected: true })).toBeVisible();
    await expect(files(page)).toBeHidden();
    await page.getByRole('navigation', { name: 'Panels' }).getByRole('button', { name: 'Files' }).tap();
    await expect(files(page)).toBeVisible();
    await page.goBack();
    await expect(files(page)).toBeHidden();
    await expect(page.getByRole('tab', { name: /Welcome/ })).toBeVisible();
  });

  test('Note Actions chooses the view, and the status bar shows no details', async ({ page }) => {
    await files(page).getByText('Welcome').tap();
    await expect(page.getByRole('group', { name: 'View' })).toBeHidden();
    await expect(page.getByRole('main').getByText(/Ln \d+/)).toBeHidden();
    const marked = page.getByRole('main').getByText('**made up**');
    await expect(marked).toBeHidden();
    // The keyboard's Done button puts it away.
    await editor(page).blur();
    await page.getByRole('button', { name: 'Note Actions' }).tap();
    await expect(menu(page).getByRole('menuitemradio', { name: 'Rich' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await menu(page).getByRole('menuitemradio', { name: 'Raw' }).tap();
    await expect(menu(page)).toBeHidden();
    await expect(marked).toBeVisible();
    // Switching the view leaves the keyboard down.
    await expect(editor(page)).not.toBeFocused();
  });

  test('a long press on a tab opens its menu, and Back closes it', async ({ page }) => {
    await files(page).getByText('Welcome').tap();
    await holdTab(page, 'Welcome');
    await expect(menu(page).getByRole('menuitem', { name: 'Pin Tab' })).toBeVisible();
    await page.goBack();
    await expect(menu(page)).toBeHidden();
    await expect(page.getByRole('tab', { name: /Welcome/ })).toBeVisible();
  });

  test('the Commands button opens the command menu', async ({ page }) => {
    await page.getByRole('navigation', { name: 'Panels' }).getByRole('button', { name: 'Commands' }).tap();
    await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible();
  });
});
