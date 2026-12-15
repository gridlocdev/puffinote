import {
  editor,
  expect,
  letAutosave,
  openApp,
  openNote,
  readData,
  runCommand,
  test,
  writeData,
} from './fixtures.ts';

test.describe('Formatting as you type', () => {
  test.beforeEach(async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
    await openNote(page, 'welcome');
  });

  test('Raw shows the Markdown markers that Rich hides', async ({ page }) => {
    const view = page.getByRole('group', { name: 'View' });
    const marked = page.getByRole('main').getByText('**made up**');
    await expect(marked).toBeHidden();
    await view.getByRole('button', { name: 'Raw' }).click();
    await expect(marked).toBeVisible();
    await view.getByRole('button', { name: 'Rich' }).click();
    await expect(marked).toBeHidden();
  });

  test("a code block's Copy button copies its code, and a selection shows over code backgrounds", async ({
    page,
    browserName,
  }) => {
    writeData('Codes.md', 'Some `inline` text.\n\n```\nconst a = 1;\nlet b = a + 2;\n```\n\nLast line.\n');
    await openApp(page);
    await openNote(page, 'codes');
    if (browserName === 'chromium')
      // Headless Chromium has a clipboard of its own.
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    // WebKit writes to the computer's real one, which a check must leave alone: the page keeps the text.
    else
      await page.evaluate(() => {
        let copied = '';
        navigator.clipboard.writeText = (text) => Promise.resolve(void (copied = text));
        navigator.clipboard.readText = () => Promise.resolve(copied);
      });
    const copy = page.getByRole('button', { name: /^Cop(y|ied)$/ });
    await expect(copy).toHaveAttribute('title', 'Copy the code in this block to the clipboard');
    await copy.click();
    await expect(copy).toContainText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('const a = 1;\nlet b = a + 2;');
    // The highlight is drawn over the text and blended in; drawn behind it, a code block's background hid it.
    const layer = await page.locator('.pn-selection-layer').evaluate((el) => {
      const cs = getComputedStyle(el);
      return { z: Number(cs.zIndex), blend: cs.mixBlendMode };
    });
    expect(layer.z).toBeGreaterThan(0);
    expect(layer.blend).toBe('multiply');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('.pn-selection-layer')).toHaveCSS('mix-blend-mode', 'screen');
  });

  test('the editing keys in Keyboard Shortcuts each do what the table says', async ({ page }) => {
    writeData('Keys.md', '# Keys\n\nalpha\n\n- one\n- two\n- three\n');
    await openApp(page);
    await openNote(page, 'keys');
    const main = page.getByRole('main');
    const saved = async (want: RegExp) => {
      await letAutosave(page);
      await expect.poll(() => readData('Keys.md')).toMatch(want);
    };
    // ⌘→ / ⌘← go to the end and the start of the row.
    await main.getByText('alpha', { exact: true }).click();
    await page.keyboard.press('ControlOrMeta+ArrowRight');
    await page.keyboard.press('ControlOrMeta+ArrowLeft');
    await page.keyboard.type('<');
    // ⌘B / ⌘I / ⌘E wrap the selection.
    for (const [key, word] of [
      ['KeyB', 'bold'],
      ['KeyI', 'it'],
      ['KeyE', 'code'],
    ] as const) {
      await page.keyboard.press('ControlOrMeta+ArrowRight');
      await page.keyboard.type(` ${word}`);
      for (let i = 0; i < word.length; i++) await page.keyboard.press('Shift+ArrowLeft');
      await page.keyboard.press(`ControlOrMeta+${key}`);
    }
    await saved(/\n<alpha \*\*bold\*\* \*it\* `code`\n/);
    // ⌘2 makes the line a heading, ⌘0 a paragraph again.
    await page.keyboard.press('ControlOrMeta+Digit2');
    await saved(/\n## <alpha/);
    await page.keyboard.press('ControlOrMeta+Digit0');
    await saved(/\n\n<alpha/);
    // ⌘L puts a checkbox on a list item; ⌥↓ moves it down one; ⌥⌘↑ to the top of the list.
    await main.getByText('two', { exact: true }).click();
    await page.keyboard.press('ControlOrMeta+KeyL');
    await saved(/- \[.\] two\n/);
    await page.keyboard.press('Alt+ArrowDown');
    await saved(/- one\n- three\n- \[.\] two\n/);
    await page.keyboard.press('Alt+ControlOrMeta+ArrowUp');
    await saved(/- \[.\] two\n- one\n- three\n/);
    // PageDown / PageUp move the caret a screen: in a short note, to the last line and back to the first.
    await page.keyboard.press('PageDown');
    await page.keyboard.type('Z');
    await page.keyboard.press('PageUp');
    await page.keyboard.type('Y');
    await saved(/^[^\n]*Y[^\n]*Keys[\s\S]*three[\s\S]*Z/);
  });

  test('⌘-click opens a link, and a click on a picture previews it', async ({ seed, page }) => {
    seed('basic');
    await page.context().route('https://example.com/**', (r) => r.fulfill({ body: 'example' }));
    await openApp(page);
    await openNote(page, 'welcome');
    const opened = page.context().waitForEvent('page');
    await page
      .getByRole('main')
      .getByText('link', { exact: true })
      .click({ modifiers: ['ControlOrMeta'] });
    const tab = await opened;
    await expect.poll(() => tab.url()).toContain('example.com');
    await tab.close();
    await openNote(page, 'packing');
    await page.getByRole('main').locator('img[src*="square.png"]').click();
    const preview = page.getByRole('dialog', { name: 'square.png' });
    await expect(preview).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();
  });

  test('Rich view keeps Markdown hidden at the caret, and a click on a link offers to edit it', async ({
    page,
  }) => {
    const main = page.getByRole('main');
    await main.getByText('made up').click();
    await expect(main.getByText('**made up**')).toBeHidden();
    await main.getByText('link', { exact: true }).click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'Open Link' })).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Edit Link…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit Link' });
    await expect(dialog.getByLabel('Address')).toHaveValue('https://example.com');
    await dialog.getByLabel('Text').fill('site');
    await dialog.getByRole('button', { name: 'OK' }).click();
    await letAutosave(page);
    await expect.poll(() => readData('Welcome.md')).toContain('and a [site](https://example.com).');
    await expect(main.locator('.pn-line', { hasText: 'This notebook' })).not.toContainText('](');
  });

  test('a table in Rich view is a grid of cells edited in place, and cells never merge', async ({ page }) => {
    await page.getByRole('main').getByText('A quote to end on.').click();
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    for (const row of ['| Item | Qty |', '| - | - |', '| Tent | 1 |']) {
      await page.keyboard.type(row);
      await page.keyboard.press('Enter');
    }
    const cells = page.locator('.pn-tablecells .pn-cell');
    await expect(cells).toHaveText(['Item', 'Qty', 'Tent', '1']);
    await expect(page.locator('.pn-tablerow')).not.toContainText(['|']);
    // Backspace at the end of the last cell deletes its text, then stops at the cell's edge.
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('2');
    await letAutosave(page);
    await expect.poll(() => readData('Welcome.md')).toContain('| Tent | 2 |');
  });

  test('Enter at the end of a task starts the next task', async ({ page }) => {
    await page.getByRole('main').getByText('Water the ferns').click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Buy stamps');
    await letAutosave(page);
    await expect.poll(() => readData('Welcome.md')).toContain('- [ ] Water the ferns\n- [ ] Buy stamps\n');
    await expect(editor(page)).toBeFocused();
  });

  test('a number typed above a numbered list joins it and the list renumbers', async ({ page }) => {
    await page.getByRole('main').getByText('made up').click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('new');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('1. one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('two');
    await page.getByRole('main').getByText('new', { exact: true }).click();
    await page.keyboard.press('Home');
    await page.keyboard.type('1. ');
    await letAutosave(page);
    await expect.poll(() => readData('Welcome.md')).toContain('\n1. new\n2. one\n3. two\n');
  });

  test('⌘Z in a dialog’s empty box leaves the note behind it alone', async ({ page }) => {
    await page.keyboard.type('x');
    await runCommand(page, 'New Folder…');
    const name = page.getByRole('dialog', { name: 'New Folder' }).getByRole('textbox');
    await expect(name).toBeFocused();
    await page.keyboard.press('ControlOrMeta+KeyZ');
    await expect(name).toBeFocused();
    await page.keyboard.press('Escape');
    await letAutosave(page);
    await expect.poll(() => readData('Welcome.md')).toMatch(/^# xWelcome/);
  });
});

test.describe('Tasks with three states', () => {
  test.beforeEach(async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
    await openNote(page, 'welcome');
  });

  test('a click on the box ticks the task and moves it below the open ones', async ({ page }) => {
    await page.getByRole('checkbox', { name: 'Water the ferns, not done' }).click();
    await expect(page.getByRole('checkbox', { name: 'Water the ferns, done' })).toBeChecked();
    await letAutosave(page);
    await expect
      .poll(() => readData('Welcome.md'))
      .toContain('- [/] Sort the receipts\n- [x] Water the ferns\n- [x] Call the plumber\n');
  });

  test('⇧⌘L steps every selected task, not just the first', async ({ page }) => {
    await page.getByRole('main').getByText('Water the ferns').click();
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ControlOrMeta+KeyL');
    await letAutosave(page);
    await expect
      .poll(() => readData('Welcome.md'))
      .toContain('- [/] Water the ferns\n- [/] Sort the receipts\n- [x] Call the plumber\n');
  });
});

test.describe('Pictures in your notes', () => {
  test('a picture in a note is drawn', async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
    await openNote(page, 'packing');
    // The editor draws it with an empty alt, so find it by its file.
    const picture = page.getByRole('main').locator('img[src*="square.png"]');
    await expect(picture).toBeVisible();
    expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(16);
  });

  test('a video in a note draws as a player with its own controls', async ({ seed, page }) => {
    seed('basic');
    writeData('Clip.md', 'Before\n\n![[clip.mp4]]\n\nAfter\n');
    writeData('clip.mp4', '');
    await openApp(page);
    await openNote(page, 'clip');
    const video = page.getByRole('main').locator('video[src*="clip.mp4"]');
    await expect(video).toBeAttached();
    expect(await video.evaluate((v: HTMLVideoElement) => v.controls && v.paused)).toBe(true);
  });

  test('a picture inside the selection is tinted with the selection colour', async ({ seed, page }) => {
    seed('basic');
    await openApp(page);
    await openNote(page, 'packing');
    const main = page.getByRole('main');
    await main.getByText('Boots').click();
    await expect(main.locator('.pn-selection-picture')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+KeyA');
    const tint = main.locator('.pn-selection-picture');
    await expect(tint).toHaveCount(1);
    const picture = await main.locator('[data-deco="image"] img').boundingBox();
    const box = await tint.boundingBox();
    expect(box?.width).toBeCloseTo(picture?.width ?? 0, 0);
    expect(box?.height).toBeCloseTo(picture?.height ?? 0, 0);
    await page.keyboard.press('ArrowDown');
    await expect(tint).toHaveCount(0);
  });

  test('Shift+arrows select past a tall picture, tinting it, and Backspace takes it whole', async ({
    seed,
    page,
  }) => {
    seed('basic');
    writeData(
      'tall.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="teal"/></svg>',
    );
    writeData('Pics.md', 'First line\n\n![shot](tall.svg)\n\nAfter\n');
    await openApp(page);
    await openNote(page, 'pics');
    const main = page.getByRole('main');
    const tint = main.locator('.pn-selection-picture');
    await main.getByText('First line', { exact: true }).click();
    await page.keyboard.press('Home');
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowDown');
    await expect(tint).toHaveCount(1);
    await page.keyboard.press('Shift+ArrowDown');
    await expect(tint).toHaveCount(1);
    // After the picture, Backspace takes all of its Markdown in one press.
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('End');
    // The caret after it stands at its bottom right, where text typed there would sit (to a pixel: the caret
    // is drawn centred on its spot).
    const picture = (await main.locator('[data-deco="image"] img').boundingBox())!;
    const near = (a: number, b: number) => Math.abs(a - b) <= 1.5;
    await expect
      .poll(async () => {
        const caret = (await main.locator('.pn-caret').boundingBox())!;
        return (
          near(caret.x, picture.x + picture.width) && near(caret.y + caret.height, picture.y + picture.height)
        );
      })
      .toBe(true);
    await page.keyboard.press('Backspace');
    await expect(main.locator('[data-deco="image"]')).toHaveCount(0);
    await letAutosave(page);
    await expect.poll(() => readData('Pics.md')).toBe('First line\n\n\n\nAfter\n');
  });

  // The next two copy for real. The desktop checks do the same in WebKit, on a clipboard of their own.
  const copies = { tag: '@own-clipboard' };
  test(
    'copying just a picture puts the picture on the clipboard as an image',
    copies,
    async ({ seed, page }) => {
      seed('basic');
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await openApp(page);
      await openNote(page, 'packing');
      const main = page.getByRole('main');
      await main.getByText('Map of the coast').click();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Home');
      await page.keyboard.press('Shift+End');
      await expect(main.locator('.pn-selection-picture')).toHaveCount(1);
      await page.keyboard.press('ControlOrMeta+KeyC');
      const types = () =>
        page.evaluate(async () => {
          const [item] = await navigator.clipboard.read().catch(() => []);
          return item?.types.toSorted().join(' ') ?? '';
        });
      await expect.poll(types).toBe('image/png text/html text/plain');
      // Pasted back into a note, it is the same link, not a second copy of the file.
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await page.keyboard.press('ControlOrMeta+KeyV');
      await letAutosave(page);
      await expect
        .poll(() => readData('Trips/Packing list.md'))
        .toContain('![A small orange square](square.png)\n![A small orange square](square.png)');
    },
  );

  test(
    'copying text with a picture puts the picture itself on the clipboard, with the text',
    copies,
    async ({ seed, page }) => {
      seed('basic');
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await openApp(page);
      await openNote(page, 'packing');
      await page.getByRole('main').getByText('Boots').click();
      await page.keyboard.press('ControlOrMeta+KeyA');
      await page.keyboard.press('ControlOrMeta+KeyC');
      const read = () =>
        page.evaluate(async () => {
          // Read again while the pictures are still being written: the clipboard changes under the first read.
          const [item] = await navigator.clipboard.read().catch(() => []);
          const types = item?.types.toSorted().join(' ') ?? '';
          if (!item?.types.includes('text/html')) return { html: '', text: '', types };
          try {
            const text = item.types.includes('text/plain')
              ? await (await item.getType('text/plain')).text()
              : '';
            return { html: await (await item.getType('text/html')).text(), text, types };
          } catch {
            return { html: '', text: '', types };
          }
        });
      let copied = { html: '', text: '', types: '' };
      await expect
        .poll(async () => (copied = await read()).html)
        .toContain('<img src="data:image/png;base64,');
      const { html, text, types } = copied;
      // The picture as an image too, for apps that paste pictures but not formatted text.
      expect(types).toBe('image/png text/html text/plain');
      expect(html).toContain('<li>Boots</li>');
      expect(html).not.toContain('src="square.png"');
      expect(text).toContain('![A small orange square](square.png)');
    },
  );
});
