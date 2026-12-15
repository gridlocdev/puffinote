// The editor in the desktop app's own web view, with the system's keys, input method, clipboard and drags: what the
// scenarios in a browser can't show. The clipboard is the run's own (`keep_off_the_clipboard` in mac.rs).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DesktopApp, DesktopPage, Sandbox } from './desktopApp.ts';
import { dialog, expect, FIXTURES, openNote, openNotebook, test } from './desktopFixtures.ts';

test.skip(process.platform !== 'darwin', 'the requests that drive the app are there on macOS only');

const SQUARE = path.join(FIXTURES, 'basic/Trips/square.png');

/** The notebook with an empty note open, and how to read what the app saved in it. */
async function empty(box: Sandbox): Promise<[DesktopApp, DesktopPage, () => Promise<string>, string]> {
  const [app, page, notebook] = await openNotebook(box, { autoSave: false });
  const note = path.join(notebook, 'Empty.md');
  await openNote(page, 'Empty');
  const saved = async () => {
    await page.press('cmd+s');
    return readFileSync(note, 'utf8');
  };
  return [app, page, saved, notebook];
}

test.describe('Desktop, browser and NAS', () => {
  test('typing, moving, selecting, undo and redo', async ({ box }) => {
    const [, page, saved] = await empty(box);
    await page.type('one two\nthree it’s "quoted" -- teh');
    await expect
      .poll(saved, 'no quotes, dashes or words are changed')
      .toBe('one two\nthree it’s "quoted" -- teh');
    await page.press('cmd+ArrowUp');
    await page.press('alt+ArrowRight');
    await page.type('X');
    await page.press('shift+cmd+ArrowRight');
    await page.press('Backspace');
    await expect.poll(saved).toBe('oneX\nthree it’s "quoted" -- teh');
    await page.press('ArrowDown');
    await page.press('Enter');
    await page.press('Backspace');
    await page.press('cmd+z');
    await page.press('cmd+z');
    await page.press('cmd+z');
    await expect.poll(saved).toBe('oneX two\nthree it’s "quoted" -- teh');
    await page.press('cmd+shift+z');
    await expect.poll(saved).toBe('oneX\nthree it’s "quoted" -- teh');
    await page.press('cmd+a');
    await page.press('Backspace');
    await expect.poll(saved).toBe('');
  });

  test('a click puts the caret where it is, and a double-click selects a word', async ({ box }) => {
    const [, page, saved] = await empty(box);
    await page.type('alpha beta gamma');
    const word = await page.evaluate(() => {
      const walker = document.createTreeWalker(document.querySelector('main')!, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent!.indexOf('beta');
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 4);
        const box = range.getBoundingClientRect();
        if (box.width > 0) return { left: box.left, x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }
      return null;
    });
    await page.request('mouse', { x: word!.left + 1, y: word!.y });
    await page.type('>');
    await expect.poll(saved).toBe('alpha >beta gamma');
    await page.press('cmd+z');
    await page.request('mouse', { x: word!.x, y: word!.y, count: 2 });
    await page.type('B');
    await expect.poll(saved).toBe('alpha B gamma');
  });

  test('an input method writes in place, and can be given up', async ({ box }) => {
    const [, page, saved] = await empty(box);
    await page.type('a ');
    await page.compose({ marked: 'に' });
    await page.compose({ marked: 'にほん' });
    await expect.poll(() => page.text()).toContain('a にほん');
    await page.compose({ insert: '日本' });
    await page.type('!');
    await expect.poll(saved).toBe('a 日本!');
    // Given up: what was marked goes, and the rest stays.
    await page.compose({ marked: 'ご' });
    await page.compose({ marked: '' });
    await page.type('.');
    await expect.poll(saved).toBe('a 日本!.');
    // A dead key: ´ then e.
    await page.compose({ marked: '´' });
    await page.compose({ insert: 'é' });
    await expect.poll(saved).toBe('a 日本!.é');
    await page.press('cmd+z');
    await expect.poll(saved).not.toContain('é');
  });

  test('cut, copy and paste, plain and formatted', async ({ box }) => {
    const [app, page, saved] = await empty(box);
    await page.type('**bold** word');
    await page.press('cmd+a');
    await page.edit('copy');
    await expect.poll(page.clipboard).toMatchObject({ text: '**bold** word', pictures: 0 });
    expect((await page.clipboard()).html).toMatch(/<(strong|b)[ >]/);
    await page.edit('cut');
    await expect.poll(saved).toBe('');
    await page.edit('paste');
    await expect.poll(saved).toBe('**bold** word');
    // Formatted text pastes as its plain text, with the note's own line ends.
    await page.clipboard({
      text: '\r\nfrom elsewhere\r\n',
      html: '<h1>from</h1><script>1</script>elsewhere',
    });
    await page.edit('paste');
    await expect.poll(saved).toBe('**bold** word\nfrom elsewhere\n');
    // Copy with nothing selected leaves the clipboard alone.
    await page.clipboard({ text: 'kept' });
    await page.press('ArrowRight');
    await page.edit('copy');
    expect((await page.clipboard()).text).toBe('kept');
    // Paste in the app's own menus reads the clipboard without asking.
    const read = await page.evaluate(() => navigator.clipboard.readText());
    expect(read).toBe('kept');
    // In a dialog's field too.
    await app.clickMenu('shell.find');
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('INPUT');
    await page.edit('paste');
    await expect
      .poll(() => page.evaluate(() => (document.activeElement as HTMLInputElement).value))
      .toBe('kept');
  });

  test('a pasted picture is saved beside the note, and copies as a picture', async ({ box }) => {
    const [, page, saved, notebook] = await empty(box);
    const before = readdirSync(notebook);
    await page.clipboard({ png: SQUARE });
    await page.edit('paste');
    await expect.poll(saved).toMatch(/^!\[.*\]\(.+\.png\)/);
    expect(readdirSync(notebook)).not.toEqual(before);
    await page.press('cmd+a');
    await page.edit('copy');
    // The pasted picture is still there until then.
    await expect.poll(page.clipboard).toMatchObject({ text: await saved(), pictures: 1 });
    const copied = await page.clipboard();
    expect(copied.text).toMatch(/^!\[.*\]\(.+\.png\)/);
    expect(copied.html).toContain('<img');
    // Pasted back, it is the same link, not a second copy of the file.
    const link = /^!\[.*?\]\(.+?\.png\)/.exec(copied.text!)![0];
    await page.press('cmd+ArrowDown');
    await page.edit('paste');
    await expect.poll(async () => (await saved()).split(link).length - 1).toBe(2);
    expect(await page.count('.pn-error')).toBe(0);
  });

  test('pictures and files dropped from Finder land where they are let go', async ({ box }) => {
    const [, page, saved, notebook] = await empty(box);
    const drop = async (selector: string, text: string | null, files: string[]) => {
      await page.request('drag', { ...(await page.middle(selector, text)), files });
      // The page says whether it takes them a moment later, as it does between two moves of the mouse.
      await expect.poll(() => page.request('drag', {})).not.toBe(0);
      return page.request('drag', { drop: true });
    };
    expect(await drop('main', null, [SQUARE])).toBe(true);
    await expect.poll(saved).toMatch(/!\[.*\]\(.+\.png\)/);
    const loose = box.at('Dropped note.md');
    writeFileSync(loose, 'dropped\n');
    await drop('[role="treeitem"] *', 'Trips', [loose]);
    await expect.poll(() => readdirSync(path.join(notebook, 'Trips'))).toContain('Dropped note.md');
    expect(readFileSync(loose, 'utf8'), 'the original stays').toBe('dropped\n');
  });

  test('find steps through a long note, and the note stays quick to type in', async ({ box }) => {
    const [app, page, notebook] = await openNotebook(box, { autoSave: false });
    const lines = Array.from({ length: 20_000 }, (_, i) => `Line ${i} of a long note, with **some** words.`);
    lines[15_000] = 'The needle is here.';
    const note = path.join(notebook, 'Long.md');
    writeFileSync(note, `${lines.join('\n')}\n`);
    await expect.poll(() => page.text()).toContain('Long');
    await openNote(page, 'Long');
    await app.clickMenu('shell.find');
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('INPUT');
    await page.type('needle');
    await page.press('Enter');
    await expect.poll(() => page.text()).toContain('The needle is here.');
    await page.press('Escape');
    await expect.poll(() => page.evaluate(() => document.activeElement?.className)).toContain('pn-input');
    const start = Date.now();
    await page.type('found the place ');
    // It takes about a third of a second. With `content-visibility` on the lines it took a minute.
    expect(Date.now() - start).toBeLessThan(8000);
    await page.press('cmd+s');
    await expect.poll(() => readFileSync(note, 'utf8')).toContain('found the place');
    expect(readFileSync(note, 'utf8').split('\n')).toHaveLength(20_001);
  });

  test('keys the page has not had yet still reach the note when the app is told to quit', async ({ box }) => {
    const [app, page, notebook] = await openNotebook(box, { autoSave: false });
    await openNote(page, 'Empty');
    // Faster than anyone types: WebKit keeps them in a queue, which the quit would overtake.
    const keys = [...'the last words'].map((text) => page.request('key', { code: 0, text }));
    await Promise.all([...keys, app.request('terminate')]);
    await expect.poll(() => dialog(page)).toBe('Save changes to “Empty.md”?');
    await page.click('[role="dialog"] button', 'Save All');
    expect(await app.exited).toBe(0);
    expect(readFileSync(path.join(notebook, 'Empty.md'), 'utf8')).toBe('the last words');
  });

  test('the system neither corrects nor capitalizes what is typed', async ({ box }) => {
    const [, page] = await empty(box);
    const field = await page.evaluate(() => {
      const input = document.querySelector<HTMLTextAreaElement>('.pn-input')!;
      return [input.spellcheck, input.getAttribute('autocorrect'), input.getAttribute('autocapitalize')];
    });
    expect(field).toEqual([false, 'off', 'off']);
  });
});
