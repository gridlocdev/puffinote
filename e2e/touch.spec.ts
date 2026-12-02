// A phone: a 390 px touch screen, as an iPhone shows the app (PRD §6.5). Every test sits in a test.describe
// named after its docs/features.md heading, so the feature map test finds it.
import type { Page } from '@playwright/test';
import { editor, expect, hold, openApp, test, waitForApp } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const menu = (page: Page) => page.getByRole('menu');
/** The note list on the screen in front. */
const notes = (page: Page) => page.getByRole('listbox');
const folders = (page: Page) => page.getByRole('navigation', { name: 'Library' });
/** The note's card in the list, by its title. */
const card = (page: Page, title: string) => notes(page).getByRole('option').filter({ hasText: title });

async function openNote(page: Page, title: string): Promise<void> {
  await card(page, title).tap();
  await expect(page.getByRole('button', { name: 'Note Actions' })).toBeVisible();
}

/** Every control a finger can reach on the screen in front, with its size, where it is under 44 × 44 pt. */
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const sel =
      'button, a[href], input, select, [role=option], [role=treeitem], [role=menuitem], .pn-checkbox';
    const small: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
      // An input inside a label is reached through the label, and a checkbox through its wider ::before.
      const box = el.closest('label') ?? el;
      const b = box.getBoundingClientRect();
      const pseudo = getComputedStyle(el, '::before');
      const grow =
        el.classList.contains('pn-checkbox') && pseudo.content !== 'none'
          ? {
              w: -parseFloat(pseudo.left) - parseFloat(pseudo.right),
              h: -parseFloat(pseudo.top) - parseFloat(pseudo.bottom),
            }
          : { w: 0, h: 0 };
      const w = b.width + grow.w;
      const h = b.height + grow.h;
      if (w < 44 || h < 44)
        small.push(
          `${el.getAttribute('aria-label') ?? el.textContent?.trim()} ${Math.round(w)}×${Math.round(h)}`,
        );
    }
    return small;
  });
}

test.describe('On a phone', () => {
  test.beforeEach(async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
  });

  test('the folders, a folder’s notes and a note are screens that ‹ and Back step through', async ({
    page,
  }) => {
    // The app starts on the note list, with no panels, tabs or rail.
    await expect(notes(page)).toBeVisible();
    await expect(page.getByRole('tablist')).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Panels' })).toBeHidden();
    await openNote(page, 'Welcome');
    await expect(notes(page)).toBeHidden();
    // Text sized for a phone: the note at 18 px.
    await expect(page.locator('.pn-editor')).toHaveCSS('font-size', '18px');
    await page.getByRole('button', { name: /^Back to / }).tap();
    await expect(notes(page)).toBeVisible();
    await page.getByRole('button', { name: 'Back to Folders' }).tap();
    // The app's own text at 16 px.
    await expect(folders(page).getByRole('button', { name: 'All notes' })).toHaveCSS('font-size', '16px');
    await folders(page).getByRole('button', { name: 'Trips' }).tap();
    await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
    await openNote(page, 'Packing list');
    // Back (the edge swipe in the iOS app) steps back the same way. The swipe slides the screen in itself, so the
    // app doesn't slide it in a second time; a tap on ‹ slides it in from the left, a note picked from the right.
    await expect(page.locator('.pn-phone-screen')).toHaveClass(/pn-phone-slide-in/);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Trips' })).toBeVisible();
    await expect(page.locator('.pn-phone-screen')).not.toHaveClass(/pn-phone-slide/);
    await openNote(page, 'Packing list');
    await page.getByRole('button', { name: /^Back to / }).tap();
    await expect(page.locator('.pn-phone-screen')).toHaveClass(/pn-phone-slide-back/);
    await page.goBack();
    await expect(folders(page)).toBeVisible();
  });

  test('every control on each screen is big enough for a finger', async ({ page }) => {
    expect(await smallTargets(page)).toEqual([]);
    await openNote(page, 'Welcome');
    expect(await smallTargets(page)).toEqual([]);
    await page.getByRole('button', { name: /^Back to / }).tap();
    await page.getByRole('button', { name: 'Back to Folders' }).tap();
    await expect(folders(page)).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    // The footer says what its buttons do, with no hover to show a tip.
    await expect(folders(page).getByRole('button', { name: 'New Folder' })).toContainText('New Folder');
  });

  test('the filter box finds a note by its text', async ({ page }) => {
    await page.getByRole('searchbox', { name: 'Filter notes by name or text' }).fill('ferns');
    await expect(card(page, 'Welcome')).toBeVisible();
    await expect(card(page, 'Empty')).toBeHidden();
  });

  test('the Outline jumps to a heading and goes away', async ({ page }) => {
    await openNote(page, 'Welcome');
    await page.getByRole('button', { name: 'Outline' }).tap();
    const outline = page.getByRole('dialog', { name: 'Outline' });
    await outline.getByText('Today').tap();
    await expect(outline).toBeHidden();
  });

  test('Note Actions chooses the view, and the status bar shows no details', async ({ page }) => {
    await openNote(page, 'Welcome');
    await expect(page.getByRole('group', { name: 'View' })).toBeHidden();
    await expect(page.getByRole('main').getByText(/Ln \d+/)).toBeHidden();
    const marked = page.getByRole('main').getByText('**made up**');
    await expect(marked).toBeHidden();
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

  test('a long press on a note in the list opens its menu, and Back closes it', async ({ page }) => {
    await hold(page, card(page, 'Welcome'));
    await expect(menu(page).getByRole('menuitem', { name: /Rename/ })).toBeVisible();
    await page.goBack();
    await expect(menu(page)).toBeHidden();
    await expect(notes(page)).toBeVisible();
  });

  test('the keyboard bar inserts a table, and Aa formats from a sheet in the keyboard’s place', async ({
    page,
  }) => {
    // Opening a note leaves the keyboard down; a tap in the note raises it.
    await openNote(page, 'Welcome');
    await expect(editor(page)).not.toBeFocused();
    await page.getByRole('main').getByText('A quote to end on.').tap();
    await expect(editor(page)).toBeFocused();
    const bar = page.getByRole('toolbar', { name: 'Formatting' });
    await bar.getByRole('button', { name: 'Table' }).tap();
    // Rich view draws it as cells, its pipes and delimiter row hidden.
    await expect(page.getByRole('main').locator('.pn-tablecells').first()).toBeVisible();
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

    // Back puts the sheet away, and leaves the note in front; ✕ brings the keyboard back.
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('button', { name: 'Note Actions' })).toBeVisible();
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

  test('New Note opens the new note, ready to type in', async ({ page }) => {
    await page.getByRole('button', { name: 'New Note' }).tap();
    await page.getByRole('dialog', { name: 'New Note' }).getByRole('button', { name: 'Create' }).tap();
    await expect(page.getByRole('button', { name: 'Note Actions' })).toBeVisible();
    await expect(editor(page)).toBeFocused();
  });

  test('Close Notebook shows the welcome screen, which the next start keeps', async ({ page }) => {
    await page.getByRole('button', { name: 'Back to Folders' }).tap();
    await page.getByRole('button', { name: /Recent Notebooks/ }).tap();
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
    await expect(notes(page)).toBeVisible();
  });

  test('the Commands button opens the command menu', async ({ page }) => {
    await page.getByRole('button', { name: 'Back to Folders' }).tap();
    await page.getByRole('button', { name: 'Commands' }).tap();
    await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible();
  });
});
