// Every test sits in a test.describe named after its docs/features.md heading, so the feature map test finds it.
import { commandMenu, editor, expect, openApp, openNote, runCommand, test, watchErrors } from './fixtures.ts';

test.describe('Finding things', () => {
  test.beforeEach(async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
  });

  test('a click on a folder keeps the keyboard in the tree, not in the open note', async ({ page }) => {
    await openNote(page, 'welcome');
    await expect(editor(page)).toBeFocused();
    const tree = page.getByRole('tree', { name: 'Files' });
    await tree.getByRole('treeitem', { name: 'Trips' }).click();
    await expect(tree.getByRole('treeitem', { name: 'Trips' })).toHaveAttribute('aria-expanded', 'true');
    await expect(tree).toBeFocused();
    await expect(tree.getByRole('treeitem', { name: 'Trips' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(tree.getByRole('treeitem', { name: 'Packing list.md' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  test('starts with no errors', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await expect(
      page.getByRole('tree', { name: 'Files' }).getByRole('treeitem', { name: 'Welcome.md' }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Backspace with nothing to delete stays in the app', async ({ page }) => {
    const home = page.url();
    await openNote(page, 'welcome');
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(200);
    expect(page.url()).toBe(home);
    await expect(page.getByRole('tab', { name: /Welcome/, selected: true })).toBeVisible();
  });

  test('the command menu runs a command', async ({ page }) => {
    await openNote(page, 'welcome');
    await runCommand(page, 'View Raw Text');
    await expect(
      page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Raw' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  test('the command menu shows each command’s shortcut', async ({ page }) => {
    await page.keyboard.press('ControlOrMeta+KeyK');
    await expect(commandMenu(page).getByRole('combobox')).toBeFocused();
    await page.keyboard.type('Go to File');
    await expect(commandMenu(page).getByRole('option').first()).toContainText(/⌘O|Ctrl\+O/);
  });

  test('Keyboard Shortcuts lists the shortcuts and names the command a pressed key runs, without running it', async ({
    page,
  }) => {
    await openNote(page, 'welcome');
    const tabs = page.getByRole('tab');
    const open = await tabs.count();
    await page.keyboard.press('ControlOrMeta+Shift+Slash');
    const dialog = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
    await expect(dialog.getByRole('searchbox', { name: 'Search shortcuts' })).toBeFocused();
    await expect(dialog.getByRole('listitem').filter({ hasText: 'Bold' }).first()).toContainText(
      /⌘B|Ctrl\+B/,
    );

    // Press a Key…, which reads Stop while it listens.
    const press = dialog.locator('button[aria-pressed]');
    await expect(press).toHaveText('Press a Key…');
    await press.click();
    await expect(press).toHaveText('Stop');
    const status = dialog.getByRole('status');
    await expect(status).toContainText('Esc stops');
    // Close Tab is only named: the tab stays open.
    await page.keyboard.press('ControlOrMeta+KeyW');
    await expect(status).toContainText('Close Tab (File)');
    await expect(tabs).toHaveCount(open);
    await page.keyboard.press('ControlOrMeta+Shift+KeyJ');
    await expect(status).toContainText('No command uses these keys');

    // Esc stops listening and leaves the dialog open; the next Esc closes it.
    await page.keyboard.press('Escape');
    await expect(press).toHaveAttribute('aria-pressed', 'false');
    await expect(dialog).toBeVisible();
    // Listening also stops on its own after a while without a key.
    await press.click();
    await expect(press).toHaveAttribute('aria-pressed', 'true');
    await page.clock.runFor(21_000);
    await expect(press).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(editor(page)).toBeFocused();
  });

  test('⌘O opens a note in a folder by part of its name', async ({ page }) => {
    await openNote(page, 'packing');
    await expect(page.getByRole('tab', { name: /Packing list/, selected: true })).toBeVisible();
    await expect(page.getByText('Rain jacket')).toBeVisible();
  });

  test('Search finds a word inside a note', async ({ page }) => {
    await page.getByRole('navigation', { name: 'Panels' }).getByRole('button', { name: 'Search' }).click();
    await page.keyboard.type('plumber');
    await page.getByRole('complementary').getByText('Call the plumber').first().click();
    await expect(page.getByRole('tab', { name: /Welcome/, selected: true })).toBeVisible();
  });

  test('Search matches words in any order, and names without their accents', async ({ page }) => {
    await page.getByRole('navigation', { name: 'Panels' }).getByRole('button', { name: 'Search' }).click();
    await page.keyboard.type('plumb call');
    const panel = page.getByRole('complementary');
    await expect(panel.getByText('Call the plumber').first()).toBeVisible();
    await page.keyboard.press('ControlOrMeta+KeyA');
    await page.keyboard.type('cafe');
    await expect(panel.getByText('Café ☕ notes.md').first()).toBeVisible();
  });

  test('Search finds a word just typed into a note', async ({ page }) => {
    await openNote(page, 'welcome');
    await page.getByRole('main').getByText('Water the ferns').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' zebrafish');
    await page.keyboard.press('ControlOrMeta+Shift+KeyF');
    await page.keyboard.type('zebra');
    await expect(
      page
        .getByRole('complementary')
        .getByText(/zebrafish/)
        .first(),
    ).toBeVisible();
  });

  test('Show in Sidebar on a search result selects its note in the file tree', async ({ page }) => {
    await page.getByRole('navigation', { name: 'Panels' }).getByRole('button', { name: 'Search' }).click();
    await page.keyboard.type('rain jacket');
    await page
      .getByRole('complementary')
      .getByText(/Rain jacket/)
      .first()
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Show in Sidebar' }).click();
    const tree = page.getByRole('tree', { name: 'Files' });
    await expect(tree.getByRole('treeitem', { name: 'Packing list.md' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(tree.getByRole('treeitem', { name: 'Trips' })).toHaveAttribute('aria-expanded', 'true');
  });

  test('Show in Sidebar on a tab selects its note in the file tree', async ({ page }) => {
    await openNote(page, 'packing');
    await page.getByRole('tab', { name: /Packing list/ }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Show in Sidebar' }).click();
    const tree = page.getByRole('tree', { name: 'Files' });
    await expect(tree.getByRole('treeitem', { name: 'Packing list.md' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(tree).toBeFocused();
  });
});
