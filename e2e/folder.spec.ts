import {
  editor,
  expect,
  letAutosave,
  openApp,
  openNote,
  openSettings,
  readData,
  readDataIfThere,
  runCommand,
  test,
  writeData,
} from './fixtures.ts';

test.describe('Keeping up with the folder', () => {
  test.beforeEach(async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
  });

  test('an edit is saved to disk a second after typing stops, and is there after a reload', async ({
    page,
  }) => {
    await openNote(page, 'empty');
    await page.keyboard.type('Ferns like shade.');
    await letAutosave(page);
    await expect.poll(() => readData('Empty.md')).toBe('Ferns like shade.');
    await openApp(page);
    await openNote(page, 'empty');
    await expect(page.getByRole('main').getByText('Ferns like shade.', { exact: true })).toBeVisible();
  });

  test('Rename asks for the name without .md and keeps the extension', async ({ page }) => {
    await page
      .getByRole('tree', { name: 'Files' })
      .getByRole('treeitem', { name: 'Welcome.md' })
      .click({
        modifiers: ['Alt'],
      });
    await page.keyboard.press('F2');
    const dialog = page.getByRole('dialog', { name: 'Rename' });
    await expect(dialog.getByRole('textbox')).toHaveValue('Welcome');
    await expect(dialog.getByText('.md', { exact: true })).toBeVisible();
    await dialog.getByRole('textbox').fill('Hello');
    await page.keyboard.press('Enter');
    await expect.poll(() => readDataIfThere('Hello.md')).toContain('# Welcome');
  });

  test('⌘⌫ on a note selected in the tree asks to delete it, and in the note it edits text', async ({
    page,
  }) => {
    await page
      .getByRole('tree', { name: 'Files' })
      .getByRole('treeitem', { name: 'Welcome.md' })
      .click({
        modifiers: ['Alt'],
      });
    await page.keyboard.press('ControlOrMeta+Backspace');
    const dialog = page.getByRole('dialog', { name: 'Delete “Welcome.md”?' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await openNote(page, 'empty');
    await page.keyboard.type('abc');
    await page.keyboard.press('ControlOrMeta+Backspace');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => readDataIfThere('Empty.md')).not.toBeNull();
  });

  test('Shift+click selects a run of rows, and Delete moves them all to the Trash and selects the row below', async ({
    page,
  }) => {
    const tree = page.getByRole('tree', { name: 'Files' });
    const row = (name: string) => tree.getByRole('treeitem', { name });
    await row('Café ☕ notes.md').click({ modifiers: ['Alt'] });
    await row('Empty.md').click({ modifiers: ['Shift'] });
    await expect(row('Café ☕ notes.md')).toHaveAttribute('aria-selected', 'true');
    await expect(row('Empty.md')).toHaveAttribute('aria-selected', 'true');
    await expect(row('Welcome.md')).toHaveAttribute('aria-selected', 'false');
    await expect(page.getByRole('tab')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Backspace');
    const dialog = page.getByRole('dialog', { name: 'Delete 2 items?' });
    await dialog.getByRole('button', { name: /Delete|Move to Trash/ }).click();
    await expect.poll(() => readDataIfThere('Empty.md')).toBeUndefined();
    await expect.poll(() => readDataIfThere('Café ☕ notes.md')).toBeUndefined();
    await expect(row('Welcome.md')).toHaveAttribute('aria-selected', 'true');
  });

  test('⌘-click adds rows to the selection and takes them out, without opening them', async ({ page }) => {
    const tree = page.getByRole('tree', { name: 'Files' });
    const row = (name: string) => tree.getByRole('treeitem', { name });
    await row('Café ☕ notes.md').click({ modifiers: ['Alt'] });
    await row('Welcome.md').click({ modifiers: ['ControlOrMeta'] });
    await row('Empty.md').click({ modifiers: ['ControlOrMeta'] });
    await row('Welcome.md').click({ modifiers: ['ControlOrMeta'] });
    await expect(row('Café ☕ notes.md')).toHaveAttribute('aria-selected', 'true');
    await expect(row('Empty.md')).toHaveAttribute('aria-selected', 'true');
    await expect(row('Welcome.md')).toHaveAttribute('aria-selected', 'false');
    await expect(page.getByRole('tab')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Backspace');
    await expect(page.getByRole('dialog', { name: 'Delete 2 items?' })).toBeVisible();
  });

  test('the menu on several selected rows offers only what acts on them all, and Move To moves them all', async ({
    page,
  }) => {
    const tree = page.getByRole('tree', { name: 'Files' });
    const row = (name: string) => tree.getByRole('treeitem', { name });
    await row('Café ☕ notes.md').click({ modifiers: ['Alt'] });
    await row('Empty.md').click({ modifiers: ['ControlOrMeta'] });
    await row('Empty.md').click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveText([
      'Open 2 Files',
      'Move 2 Items To…',
      /^Delete 2 Items…/,
    ]);
    await menu.getByRole('menuitem', { name: 'Move 2 Items To…' }).click();
    await expect(page.getByRole('dialog', { name: 'Move 2 items To' })).toBeVisible();
    await page.keyboard.type('Trips');
    await expect(page.getByRole('option', { name: /Trips/ })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect.poll(() => readDataIfThere('Trips/Empty.md')).toBeDefined();
    await expect.poll(() => readDataIfThere('Trips/Café ☕ notes.md')).toBeDefined();
    // One ⌘Z in the tree takes both back.
    await row('Welcome.md').click({ modifiers: ['Alt'] });
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => readDataIfThere('Empty.md')).toBeDefined();
    await expect.poll(() => readDataIfThere('Café ☕ notes.md')).toBeDefined();
    await expect(page.getByText('Undid the move of 2 items.')).toBeVisible();
  });

  test('⌘Z in the file tree brings a deleted note back, and ⇧⌘Z deletes it again', async ({ page }) => {
    const tree = page.getByRole('tree', { name: 'Files' });
    await tree.getByRole('treeitem', { name: 'Empty.md' }).click({ modifiers: ['Alt'] });
    await page.keyboard.press('ControlOrMeta+Backspace');
    await page
      .getByRole('dialog', { name: 'Delete “Empty.md”?' })
      .getByRole('button', { name: /Move to Trash/ })
      .click();
    await expect.poll(() => readDataIfThere('Empty.md')).toBeUndefined();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => readDataIfThere('Empty.md')).toBeDefined();
    await expect(tree.getByRole('treeitem', { name: 'Empty.md' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => readDataIfThere('Empty.md')).toBeUndefined();
    await expect(page.getByText('Redid the deletion of “Empty.md”.')).toBeVisible();
  });

  test('Move To a folder that has a note of the same name offers to rename the one moving', async ({
    page,
  }) => {
    writeData('Trips/Welcome.md', 'theirs\n');
    await openApp(page);
    await page
      .getByRole('tree', { name: 'Files' })
      .getByRole('treeitem', { name: 'Welcome.md' })
      .click({
        modifiers: ['Alt'],
      });
    await runCommand(page, 'Move To');
    await page.keyboard.type('Trips');
    await expect(page.getByRole('option', { name: /Trips/ })).toBeVisible();
    await page.keyboard.press('Enter');
    const asked = page.getByRole('dialog', { name: '“Welcome.md” is already there' });
    await expect(asked).toContainText('A note named “Welcome.md” is already in “Trips”.');
    await asked.getByRole('button', { name: 'Rename…' }).click();
    const named = page.getByRole('dialog', { name: 'Move “Welcome.md” To Trips' });
    await expect(named.getByRole('textbox')).toHaveValue('Welcome 2');
    await named.getByRole('textbox').fill('Welcome old');
    await page.keyboard.press('Enter');
    await expect.poll(() => readDataIfThere('Trips/Welcome old.md')).toContain('# Welcome');
    expect(readData('Trips/Welcome.md')).toBe('theirs\n');
    await expect.poll(() => readDataIfThere('Welcome.md')).toBeUndefined();
  });

  test('Move To a folder that has a folder of the same name offers to merge them', async ({ page }) => {
    writeData('Old/Trips/Packing list.md', 'older list\n');
    writeData('Old/Trips/Tickets.md', 'tickets\n');
    await openApp(page);
    const tree = page.getByRole('tree', { name: 'Files' });
    await tree.getByRole('treeitem', { name: 'Old' }).click();
    // “Old” is open now, so its Trips comes before the top level's.
    await tree.getByRole('treeitem', { name: 'Trips' }).first().click();
    await runCommand(page, 'Move To');
    // The top level comes first in the list.
    await page.keyboard.press('Enter');
    const asked = page.getByRole('dialog', { name: '“Trips” is already there' });
    await expect(asked).toContainText('A folder named “Trips” is already in the top level.');
    await asked.getByRole('button', { name: 'Merge' }).click();
    await expect.poll(() => readDataIfThere('Trips/Tickets.md')).toBe('tickets\n');
    expect(readData('Trips/Packing list.md')).not.toBe('older list\n');
    expect(readData('Trips/Packing list 2.md')).toBe('older list\n');
    await expect.poll(() => readDataIfThere('Old/Trips/Tickets.md')).toBeUndefined();
    await expect(page.getByText('Merged the two “Trips” folders.')).toBeVisible();
  });

  test('a note changed by another app shows the new text', async ({ page }) => {
    await openNote(page, 'café');
    writeData('Café ☕ notes.md', '# Café ☕ notes\n\nRewritten somewhere else.\n');
    await runCommand(page, 'Refresh Notebook');
    await expect(page.getByRole('main').getByText('Rewritten somewhere else.')).toBeVisible();
  });

  test('a note changed by another app under unsaved edits is flagged, and Keep My Version writes the edits', async ({
    page,
  }) => {
    const settings = await openSettings(page);
    await settings.getByRole('checkbox', { name: 'Save automatically' }).uncheck();
    await settings.getByRole('button', { name: 'Done' }).click();
    await openNote(page, 'café');
    await page.keyboard.type('Mine. ');
    writeData('Café ☕ notes.md', 'Theirs.\n');
    await runCommand(page, 'Refresh Notebook');
    await expect(page.getByText('“Café ☕ notes.md” changed on disk since you opened it.')).toBeVisible();
    // Nothing is written over their version until the user chooses, and the edit is still there.
    await letAutosave(page);
    expect(readData('Café ☕ notes.md')).toBe('Theirs.\n');
    await expect(page.getByRole('main').getByText(/Mine\./)).toBeVisible();
    await page.getByRole('button', { name: 'Keep My Version' }).click();
    await expect.poll(() => readData('Café ☕ notes.md')).toMatch(/^# Mine\. Café/);
    await expect(page.getByText('changed on disk since you opened it.')).toBeHidden();
    await expect(editor(page)).toBeAttached();
  });

  test('Reload from Disk takes the other app’s version over unsaved edits', async ({ page }) => {
    const settings = await openSettings(page);
    await settings.getByRole('checkbox', { name: 'Save automatically' }).uncheck();
    await settings.getByRole('button', { name: 'Done' }).click();
    await openNote(page, 'café');
    await page.keyboard.type('Mine. ');
    writeData('Café ☕ notes.md', 'Theirs.\n');
    await runCommand(page, 'Refresh Notebook');
    await page.getByRole('button', { name: 'Reload from Disk' }).click();
    await expect(page.getByRole('main').getByText('Theirs.')).toBeVisible();
    await expect(page.getByRole('main').getByText(/Mine\./)).toBeHidden();
    expect(readData('Café ☕ notes.md')).toBe('Theirs.\n');
  });
});

test.describe('Settings per notebook', () => {
  test('a setting for this notebook is saved inside the notebook', async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
    const settings = await openSettings(page, 'This Notebook');
    await settings.getByRole('combobox', { name: 'Layout' }).selectOption({ label: 'Library and note list' });
    await settings.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('navigation', { name: 'Library' })).toBeVisible();
    await expect.poll(() => readDataIfThere('.puffinote/settings.json')).toMatch(/"layout":\s*"library"/);
  });
});
