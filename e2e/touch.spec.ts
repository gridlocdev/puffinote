// A phone: a 390 px touch screen, as an iPhone shows the app (PRD §6.5). Every test sits in a test.describe
// named after its docs/features.md heading, so the feature map test finds it.
import type { Page } from '@playwright/test';
import { editor, expect, openApp, test, waitForApp } from './fixtures.ts';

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
    // Text sized for a phone: the note at 18 px, the app's own text at 16 px.
    await expect(page.locator('.pn-editor')).toHaveCSS('font-size', '18px');
    await expect(page.getByRole('tab', { name: /Welcome/ })).toHaveCSS('font-size', '16px');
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

  test('the keyboard bar inserts a table, and Aa formats from a sheet in the keyboard’s place', async ({
    page,
  }) => {
    await files(page).getByText('Welcome').tap();
    // Opening a note leaves the keyboard down; a tap in the note raises it.
    await expect(page.getByRole('tab', { name: /Welcome/, selected: true })).toBeVisible();
    await expect(editor(page)).not.toBeFocused();
    await page.getByRole('main').getByText('A quote to end on.').tap();
    await expect(editor(page)).toBeFocused();
    const bar = page.getByRole('toolbar', { name: 'Formatting' });
    await bar.getByRole('button', { name: 'Table' }).tap();
    await expect(page.getByRole('main').getByText('| --- | --- |')).toBeVisible();
    await expect(editor(page)).toBeFocused();

    await bar.getByRole('button', { name: 'Format' }).tap();
    const sheet = page.getByRole('region', { name: 'Format' });
    await expect(sheet).toBeVisible();
    await expect(bar).toBeHidden();
    await expect(editor(page)).not.toBeFocused();
    await expect(sheet.getByRole('button', { name: 'Body' })).toHaveAttribute('aria-pressed', 'true');
    await sheet.getByRole('button', { name: 'Subheading' }).tap();
    await expect(sheet.getByRole('button', { name: 'Subheading' })).toHaveAttribute('aria-pressed', 'true');
    // The style in use stays when tapped again.
    await sheet.getByRole('button', { name: 'Subheading' }).tap();
    await expect(sheet.getByRole('button', { name: 'Subheading' })).toHaveAttribute('aria-pressed', 'true');
    await expect(editor(page)).not.toBeFocused();

    // Back puts the sheet away; ✕ brings the keyboard back.
    await page.goBack();
    await expect(sheet).toBeHidden();
    await editor(page).focus();
    await bar.getByRole('button', { name: 'Format' }).tap();
    await sheet.getByRole('button', { name: 'Close' }).tap();
    await expect(sheet).toBeHidden();
    await expect(editor(page)).toBeFocused();
    await expect(bar).toBeVisible();
    // The bar sits on the keyboard: no empty status bar under it.
    await expect(page.locator('.pn-status')).toHaveCSS('height', '0px');

    // ✓ puts the keyboard away, and the bar with it.
    await bar.getByRole('button', { name: 'Hide Keyboard' }).tap();
    await expect(editor(page)).not.toBeFocused();
    await expect(bar).toBeHidden();
  });

  test('the app starts on Files, and Search takes the keyboard only when picked', async ({ page }) => {
    const rail = page.getByRole('navigation', { name: 'Panels' });
    await rail.getByRole('button', { name: 'Search' }).tap();
    const box = page.getByRole('searchbox');
    await expect(box).toBeFocused();
    // Let the notebook keep Search as its panel, then start again.
    await page.waitForTimeout(1000);
    await openApp(page);
    await expect(files(page)).toBeVisible();
    await expect(box).toBeHidden();
  });

  test('Close Notebook shows the welcome screen, which the next start keeps', async ({ page }) => {
    await page
      .getByRole('navigation', { name: 'Panels' })
      .getByRole('button', { name: /Recent Notebooks/ })
      .tap();
    await menu(page).getByRole('menuitem', { name: 'Close Notebook' }).tap();
    const pick = page.getByRole('button', { name: /^Open “/ });
    await expect(pick).toBeVisible();
    // Sized for a finger.
    expect((await pick.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.reload();
    await expect(pick).toBeVisible();
    await pick.tap();
    await waitForApp(page);
    await page.reload();
    await waitForApp(page);
    await expect(files(page)).toBeVisible();
  });

  test('the Commands button opens the command menu', async ({ page }) => {
    await page.getByRole('navigation', { name: 'Panels' }).getByRole('button', { name: 'Commands' }).tap();
    await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible();
  });
});
