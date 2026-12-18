// The desktop app: the debug build, headless, each run with a throwaway home, profile and notebook (`Sandbox`), which
// matter: the app reopens the notebooks its profile remembers, and it must never open the owner's. `just e2e-desktop`
// builds it first. The requests that stand for the mouse, the keyboard and the Dock exist on macOS only.
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { BINARY } from './desktopApp.ts';
import {
  dialog,
  expect,
  FIXTURES,
  notebookIn,
  openNote,
  openNotebook,
  ready,
  test,
} from './desktopFixtures.ts';

test.skip(process.platform !== 'darwin', 'the requests that drive the app are there on macOS only');

test.describe('Desktop, browser and NAS', () => {
  test('a headless run refuses to start without a profile of its own', async ({ box }) => {
    const env = {
      ...process.env,
      HOME: box.home,
      CFFIXED_USER_HOME_DIR: box.home,
      PUFFINOTE_HEADLESS: '1',
    };
    const own = path.join(box.home, 'Library/Application Support/Puffinote');
    for (const args of [[], [`--user-data-dir=${own}`]]) {
      const run = spawnSync(BINARY, args, { env, encoding: 'utf8' });
      expect(run.status).toBe(2);
      expect(run.stderr).toContain('profile');
    }
    expect(existsSync(own)).toBe(false);
  });

  test('with no notebook, the welcome screen fills the window, centred', async ({ box }) => {
    const page = box.start().page();
    await expect.poll(() => page.count('.pw-welcome h1')).toBe(1);
    const fit = await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const [shell, main, page] = [box('.pn-shell'), box('.pn-shell-main'), box('.pw-welcome')];
      return {
        gaps: [shell.right - main.right, shell.bottom - main.bottom],
        sides: page.left - (innerWidth - page.right),
        bottom: shell.bottom - innerHeight,
      };
    });
    expect(fit.gaps).toEqual([0, 0]);
    expect(Math.abs(fit.sides)).toBeLessThanOrEqual(1);
    expect(fit.bottom).toBeLessThanOrEqual(0);
  });

  test('opens a notebook named on the command line, with nothing on the screen', async ({ box }) => {
    const [app, page, notebook] = await openNotebook(box);
    expect(await page.text()).toContain('Welcome');
    const [window, ...more] = await app.windows();
    expect(more).toEqual([]);
    expect(window).toMatchObject({ title: 'Notebook — Puffinote', visible: false, file: null });
    expect(window!.lights).toEqual([23, 17]);
    expect(await app.shown()).toBe(false);
    expect((await app.log()).recent).toEqual([notebook]);
    const menus = await app.menu();
    expect(menus.map((m) => m.menu)).toEqual([
      'Puffinote',
      'File',
      'Edit',
      'Insert',
      'Format',
      'View',
      'Go',
      'Window',
      'Help',
    ]);
    expect(menus[2]!.items).toEqual(expect.arrayContaining(['Cut', 'Copy', 'Paste']));
    expect(app.stderr).toBe('');
  });

  test('the folder dialog opens a notebook, and the next start reopens it', async ({ box }) => {
    const notebook = notebookIn(box);
    const first = box.start();
    const page = first.page();
    await expect.poll(() => page.count('.pw-welcome h1')).toBe(1);
    // Cancelled first: nothing opens.
    await first.clickMenu('shell.openNotebook');
    await expect.poll(async () => (await first.log()).dialogs).toEqual([{ pick: 'folder' }]);
    expect(await page.count('.pw-welcome')).toBe(1);
    await first.answer(notebook);
    await first.clickMenu('shell.openNotebook');
    await ready(page);
    expect(JSON.parse(readFileSync(path.join(box.profile, 'granted-folders.json'), 'utf8'))).toEqual([
      notebook,
    ]);
    await first.clickMenu('app:quit').catch(() => undefined);
    expect(await first.exited).toBe(0);

    const again = box.start();
    await ready(again.page());
    expect((await again.windows())[0]!.title).toBe('Notebook — Puffinote');
  });

  test('the first start brings the notebook, settings and unsaved text of the Electron version', async ({
    box,
  }) => {
    // The paths are in the old storage, so this one can't be in the throwaway folder.
    const old = '/tmp/puffinote-e2e-electron';
    rmSync(old, { recursive: true, force: true });
    mkdirSync(`${old}/Notebook/.puffinote`, { recursive: true });
    try {
      writeFileSync(`${old}/Notebook/.puffinote/settings.json`, '{"autoSave":false}');
      writeFileSync(`${old}/Notebook/Plan.md`, '# Plan\n\nA made-up note.\n');
      cpSync(path.join(FIXTURES, 'electron-profile'), box.profile, { recursive: true });
      const app = box.start();
      const page = app.page();
      await ready(page);
      expect((await app.log()).dialogs, 'the folder needs no new permission').toEqual([]);
      const kept = await page.evaluate(() => ({
        dark: document.documentElement.dataset.theme,
        zoom: localStorage.getItem('puffinote.zoom'),
      }));
      expect(kept).toEqual({ dark: 'dark', zoom: '1.2' });
      await openNote(page, 'Plan');
      await page.click('[role="alert"] button', 'Restore');
      await expect.poll(() => page.text()).toContain('Not saved yet 🎉');
      expect(readFileSync(`${old}/Notebook/Plan.md`, 'utf8')).not.toContain('Not saved yet');
      // Only once: what is changed here isn't undone by the next start.
      await page.evaluate(() => localStorage.setItem('puffinote.zoom', '1'));
      await expect.poll(() => existsSync(path.join(box.profile, 'electron-import.json'))).toBe(true);
      await app.end();
      const again = box.start().page();
      await ready(again);
      expect(await again.evaluate(() => localStorage.getItem('puffinote.zoom'))).toBe('1');
    } finally {
      await box.clean();
      rmSync(old, { recursive: true, force: true });
    }
  });

  test('the menu saves a note, and closing with an unsaved edit asks first', async ({ box }) => {
    const [app, page, notebook] = await openNotebook(box, { autoSave: false });
    const note = path.join(notebook, 'Welcome.md');
    const before = readFileSync(note, 'utf8');
    await openNote(page, 'Welcome');
    await page.type('menu-');
    await expect.poll(async () => (await app.windows())[0]!.edited).toBe(true);
    await expect.poll(() => app.clickMenu('shell.save')).toBe(true);
    await expect.poll(() => readFileSync(note, 'utf8').length).toBe(before.length + 5);
    await expect.poll(async () => (await app.windows())[0]!.edited).toBe(false);

    await page.type('close-');
    const ask = 'Save changes to “Welcome.md”?';
    await page.request('close');
    await expect.poll(() => dialog(page)).toBe(ask);
    await page.click('[role="dialog"] button', 'Cancel');
    await expect.poll(() => dialog(page)).toBe(null);
    expect(await app.windows()).toHaveLength(1);
    expect(readFileSync(note, 'utf8')).not.toContain('close-');

    await page.request('close');
    await expect.poll(() => dialog(page)).toBe(ask);
    await page.click('[role="dialog"] button', 'Save All');
    await expect.poll(async () => (await app.windows()).length).toBe(0);
    expect(readFileSync(note, 'utf8')).toContain('menu-close-');
    // The app goes on without a window, and the Dock brings one back.
    await app.request('reopen');
    await expect.poll(async () => (await app.windows()).length).toBe(1);
    const back = app.page();
    await ready(back);
    expect(app.stderr).toBe('');
    expect(await app.shown()).toBe(false);
  });

  test('a menu tick shows what the page says, also right after a click', async ({ box }) => {
    const [app, page] = await openNotebook(box);
    await openNote(page, 'Welcome');
    await expect.poll(() => app.checked('view.viewRich')).toBe(true);
    await app.clickMenu('view.viewRich');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    expect(await app.checked('view.viewRich')).toBe(true);
    await app.clickMenu('view.viewRaw');
    await expect.poll(() => app.checked('view.viewRaw')).toBe(true);
    expect(await app.checked('view.viewRich')).toBe(false);
  });

  test('a Markdown file opens in a window that edits only it', async ({ box }) => {
    const folder = box.at('Loose');
    mkdirSync(folder);
    const note = path.join(folder, 'Shopping.md');
    writeFileSync(note, '# Shopping\n');
    writeFileSync(path.join(folder, 'Other.md'), 'other\n');
    const app = box.start(note);
    const page = app.page();
    await ready(page);
    expect((await app.windows()).map((w) => w.file)).toEqual([note]);
    expect((await app.log()).recent).toEqual([note]);
    // No file tree, no tabs: just the note.
    expect(await page.count('[role="tree"], [role="tablist"]')).toBe(0);
    await page.click('main *', 'Shopping');
    await page.press('cmd+ArrowDown');
    await page.type('Eggs');
    await page.press('cmd+s');
    await expect.poll(() => readFileSync(note, 'utf8')).toBe('# Shopping\nEggs');
    const refused = await page.evaluate(async (folder) => {
      const { puffinoteNative: native } = globalThis as unknown as { puffinoteNative: Record<string, Call> };
      type Call = (...args: unknown[]) => Promise<unknown>;
      const say = (p: Promise<unknown>) =>
        p.then(
          () => 'done',
          (e: Error) => e.message,
        );
      const bytes = new Uint8Array([1]);
      return {
        write: await say(native.write!(`${folder}/Other.md`, bytes, null, true, false)),
        trash: await say(native.trash!(`${folder}/Shopping.md`)),
        move: await say(native.move!(`${folder}/Other.md`, `${folder}/B.md`)),
        list: ((await native.list!(folder)) as { name: string }[]).map((e) => e.name),
        above: await say(native.list!(`${folder}/..`)),
        beside: await say(native.read!(`${folder}/Other.md`)),
      };
    }, folder);
    expect(refused).toEqual({
      write: 'Forbidden',
      trash: 'Forbidden',
      move: 'Forbidden',
      list: ['Shopping.md'],
      above: 'Forbidden',
      beside: 'done',
    });
    expect(readFileSync(path.join(folder, 'Other.md'), 'utf8')).toBe('other\n');
    expect(readdirSync(folder), 'no state is kept beside the file').toEqual(['Other.md', 'Shopping.md']);
    // Another app changes it: the window follows.
    writeFileSync(note, '# Shopping\nEggs and milk');
    await expect.poll(() => page.text()).toContain('Eggs and milk');
    await page.press('cmd+w');
    await expect.poll(async () => (await app.windows()).length).toBe(0);
  });

  test('files and folders from Finder or a second start go to the right window', async ({ box }) => {
    const [app, , notebook] = await openNotebook(box);
    const loose = box.at('Loose ü&#?');
    mkdirSync(loose);
    for (const name of ['A.md', 'B.markdown', 'c.txt']) writeFileSync(path.join(loose, name), `In ${name}\n`);
    const files = async () => (await app.windows()).map((w) => w.file && path.basename(w.file));
    await app.request('open', [path.join(loose, 'A.md'), path.join(loose, 'c.txt')]);
    await expect.poll(files).toEqual([null, 'A.md']);
    const a = app.page((await app.windows())[1]!.label);
    await expect.poll(() => a.text()).toContain('In A.md');
    // Open already: no second window.
    await app.request('start-again', { args: ['A.md', 'B.markdown'], cwd: loose });
    await expect.poll(files).toEqual([null, 'A.md', 'B.markdown']);
    const places = (await app.windows()).map((w) => w.place);
    expect(places[2]![0] - places[1]![0]).toBe(28);

    // A folder takes over the notebook window, not a file's.
    const other = box.at('Other');
    mkdirSync(other);
    writeFileSync(path.join(other, 'Only.md'), 'x');
    await app.request('open', [other]);
    await expect.poll(async () => (await app.windows())[0]!.title).toBe('Other — Puffinote');
    expect(await files()).toEqual([null, 'A.md', 'B.markdown']);
    await app.request('start-again', { args: [notebook], cwd: '/' });
    await expect.poll(async () => (await app.windows())[0]!.title).toBe('Notebook — Puffinote');

    // Without its window, the next folder gets a new one.
    await app.page((await app.windows())[0]!.label).request('close');
    await expect.poll(files).toEqual(['A.md', 'B.markdown']);
    await app.request('open', [other]);
    await expect.poll(files).toEqual(['A.md', 'B.markdown', null]);
    await expect.poll(async () => (await app.windows())[2]!.title).toBe('Other — Puffinote');
    expect(app.stderr).toBe('');
  });

  test('changes by other apps show, and never disappear under a save', async ({ box }) => {
    const [app, page, notebook] = await openNotebook(box, { autoSave: false });
    const note = path.join(notebook, 'Welcome.md');
    await openNote(page, 'Welcome');
    writeFileSync(path.join(notebook, 'From elsewhere.md'), 'new\n');
    await expect.poll(() => page.text()).toContain('From elsewhere');
    writeFileSync(note, 'Written by another app\n');
    await expect.poll(() => page.text()).toContain('Written by another app');
    // Both sides change it: the page says so, and the file stays as the other app left it.
    await page.type('mine ');
    writeFileSync(note, 'Their second text\n');
    await expect.poll(() => page.count('[role="alert"]')).toBe(1);
    await page.press('cmd+s');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    expect(readFileSync(note, 'utf8')).toBe('Their second text\n');
    expect(await page.text()).toContain('mine');
    expect(app.stderr).toBe('');
  });

  test('its own saves are not reported as changes', async ({ box }) => {
    const [, page, notebook] = await openNotebook(box);
    const changes = await page.evaluate(async (notebook) => {
      const native = (globalThis as unknown as { puffinoteNative: Native }).puffinoteNative;
      interface Native {
        onChanged(cb: (paths: string[]) => void): () => void;
        write(...args: unknown[]): Promise<string>;
      }
      const seen: string[] = [];
      native.onChanged((paths) => seen.push(...paths));
      const bytes = new TextEncoder().encode('mine');
      // In order, also when asked for at once.
      const versions = [null, null, null].map(() =>
        native.write(`${notebook}/Own.md`, bytes, null, false, false),
      );
      await Promise.all(versions);
      await new Promise((r) => setTimeout(r, 900));
      return seen.filter((p) => p.endsWith('Own.md'));
    }, notebook);
    expect(changes).toEqual([]);
  });

  test('nothing outside the notebook can be read, written or moved', async ({ box }) => {
    const notebook = notebookIn(box);
    const secret = box.at('secret.md');
    writeFileSync(secret, 'secret');
    symlinkSync(secret, path.join(notebook, 'leak.md'));
    symlinkSync(box.folder, path.join(notebook, 'out'));
    const app = box.start(notebook);
    const page = app.page();
    await ready(page);
    const said = await page.evaluate(
      async ({ notebook, secret }) => {
        type Call = (...args: unknown[]) => Promise<unknown>;
        const { puffinoteNative: native } = globalThis as unknown as {
          puffinoteNative: Record<string, Call>;
        };
        const say = (p: Promise<unknown>) =>
          p.then(
            () => 'done',
            (e: Error) => e.message,
          );
        const bytes = new Uint8Array([1]);
        const out: string[] = [];
        for (const p of [
          secret,
          `${notebook}/../secret.md`,
          `${notebook}/leak.md`,
          `${notebook}/out/secret.md`,
          'a.md',
        ])
          out.push(
            await say(native.read!(p)),
            await say(native.write!(p, bytes, null, true, false)),
            await say(native.move!(p, `${notebook}/x.md`)),
            await say(native.trash!(p)),
            await say(native.reveal!(p)),
            await say(native.openExternal!(p)),
            await say(native.mkdir!(p)),
          );
        // The notebook folder itself neither moves nor goes to the Trash.
        out.push(await say(native.trash!(notebook)), await say(native.move!(notebook, `${notebook}2`)));
        const load = (url: string): Promise<unknown> =>
          new Promise((r) => {
            const img = new Image();
            img.onload = () => r('loaded');
            img.onerror = () => r('refused');
            img.src = url;
          });
        const url = native.fileUrl as unknown as (p: string) => string;
        return {
          out: [...new Set(out)],
          inside: await load(url(`${notebook}/Trips/square.png`)),
          outside: await load(url(secret)),
        };
      },
      { notebook, secret },
    );
    expect(said).toEqual({ out: ['Forbidden'], inside: 'loaded', outside: 'refused' });
    expect(readFileSync(secret, 'utf8')).toBe('secret');
  });

  test('an ungranted folder opens only when the user agrees', async ({ box }) => {
    const [app, page] = await openNotebook(box);
    const other = box.at('Other');
    mkdirSync(other);
    const list = () =>
      page.evaluate(
        (dir) =>
          (
            globalThis as unknown as { puffinoteNative: { list(d: string): Promise<unknown[]> } }
          ).puffinoteNative
            .list(dir)
            .then(
              (l) => l.length,
              (e: Error) => e.message,
            ),
        other,
      );
    expect(await list()).toBe('Opening the folder was cancelled');
    await app.answer('Open');
    expect(await list()).toBe(0);
    expect((await app.log()).dialogs).toHaveLength(2);
    expect((await app.log()).dialogs[0]!.message).toBe('Open “Other” as a notebook?');
    expect(await list()).toBe(0);
  });

  test('delete, rename, reveal, links and documents go through the system', async ({ box }) => {
    const notebook = notebookIn(box);
    for (const name of ['Paper.pdf', 'run.command']) writeFileSync(path.join(notebook, name), 'x');
    writeFileSync(path.join(notebook, 'Links.md'), 'A [site](https://example.com/a?b=1) to see\n');
    const app = box.start(notebook);
    const page = app.page();
    await ready(page);
    const call = (name: string, ...args: string[]) =>
      page.evaluate(
        ({ name, args }) =>
          (globalThis as unknown as { puffinoteNative: Record<string, (...a: string[]) => Promise<void>> })
            .puffinoteNative[name]!(...args).then(
            () => 'done',
            (e: Error) => e.message,
          ),
        { name, args },
      );
    await call('openExternal', path.join(notebook, 'Paper.pdf'));
    await call('openExternal', path.join(notebook, 'run.command'));
    await call('reveal', path.join(notebook, 'Welcome.md'));
    expect(await call('move', path.join(notebook, 'Empty.md'), path.join(notebook, 'Welcome.md'))).toContain(
      'PUFFINOTE_CONFLICT_EXISTS',
    );
    expect(await call('read', path.join(notebook, 'Gone.md'))).toBe('PUFFINOTE_NOT_FOUND: Gone.md');
    expect(await call('trash', path.join(notebook, 'Empty.md'))).toBe('done');
    expect(await call('trash', path.join(notebook, 'Empty.md')), 'gone already').toBe('done');
    expect(readdirSync(path.join(box.profile, 'Trash'))).toEqual(['Empty.md']);
    await expect.poll(() => page.text()).not.toContain('Empty');

    await openNote(page, 'Links');
    await page.evaluate(() => {
      window.open('https://example.com/b');
      window.open('file:///etc/hosts');
      const a = document.body.appendChild(document.createElement('a'));
      a.href = 'https://example.com/c';
      a.click();
    });
    await expect
      .poll(async () => (await app.log()).links)
      .toEqual(['https://example.com/b', 'https://example.com/c']);
    const log = await app.log();
    expect(log.opened).toEqual([path.join(notebook, 'Paper.pdf')]);
    expect(log.revealed.map((p) => path.basename(p))).toEqual(['run.command', 'Welcome.md']);
    expect(await app.loads(), 'the page stays').toBe(1);
  });

  test('a video in a note plays, in the ranges the player asks for', async ({ box }) => {
    const [, page, notebook] = await openNotebook(box);
    // A tenth of a second of silence is enough of a clip.
    const samples = 800;
    const wav = Buffer.alloc(44 + samples);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + samples, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(8000, 28);
    wav.writeUInt16LE(1, 32);
    wav.writeUInt16LE(8, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(samples, 40);
    wav.fill(128, 44);
    writeFileSync(path.join(notebook, 'clip.wav'), wav);
    const seconds = await page.evaluate(
      (file) =>
        new Promise<number | string>((resolve) => {
          const video = document.createElement('video');
          video.muted = true;
          video.onloadedmetadata = () => resolve(video.duration);
          video.onerror = () => resolve(video.error?.message ?? 'failed');
          video.src = (
            globalThis as unknown as { puffinoteNative: { fileUrl(p: string): string } }
          ).puffinoteNative.fileUrl(file);
          document.body.append(video);
        }),
      path.join(notebook, 'clip.wav'),
    );
    expect(seconds).toBeCloseTo(0.1, 2);
  });

  test('a note with unsaved text comes back when the page’s process ends', async ({ box }) => {
    const [app, page] = await openNotebook(box, { autoSave: false });
    await openNote(page, 'Welcome');
    await page.type('unsaved-');
    // A recovery copy is made a second after the last edit, and WebKit writes it half a second later.
    await page.evaluate(() => new Promise((r) => setTimeout(r, 2000)));
    await page.request('crash');
    await expect.poll(() => app.loads()).toBe(2);
    await ready(page);
    await page.click('[role="alert"] button', 'Restore');
    await expect.poll(() => page.text()).toContain('unsaved-');
    // The window still works: its menus, and closing.
    await expect.poll(() => app.clickMenu('shell.save')).toBe(true);
    await expect.poll(async () => (await app.windows())[0]!.edited).toBe(false);
    await page.request('close');
    await expect.poll(async () => (await app.windows()).length).toBe(0);
  });

  test('a page that hangs can be closed anyway, or waited for', async ({ box }) => {
    const [app, page] = await openNotebook(box);
    const hang = () =>
      page.request(
        'eval',
        'setTimeout(() => { for (const end = Date.now() + 8000; Date.now() < end;); }); 1',
      );
    await hang();
    await page.request('close');
    await expect.poll(async () => (await app.log()).dialogs.length, { timeout: 8000 }).toBe(1);
    expect((await app.log()).dialogs[0]).toMatchObject({
      message: 'Puffinote is not responding.',
      buttons: ['Wait', 'Close Anyway'],
    });
    expect(await app.windows()).toHaveLength(1);
    await app.answer('Close Anyway');
    await page.request('close');
    await expect.poll(async () => (await app.windows()).length, { timeout: 8000 }).toBe(0);
  });

  test('Quit asks every window, and a Cancel calls it off', async ({ box }) => {
    const [app, page, notebook] = await openNotebook(box, { autoSave: false });
    const loose = box.at('Loose.md');
    writeFileSync(loose, 'loose\n');
    await openNote(page, 'Welcome');
    await page.type('keep-');
    await app.request('open', [loose]);
    await expect.poll(async () => (await app.windows()).length).toBe(2);
    await ready(app.page((await app.windows())[1]!.label));
    await app.clickMenu('app:quit');
    await expect.poll(() => dialog(page)).toBe('Save changes to “Welcome.md”?');
    // The window with nothing to save is gone.
    await expect.poll(async () => (await app.windows()).length).toBe(1);
    await page.click('[role="dialog"] button', 'Cancel');
    await expect.poll(() => dialog(page)).toBe(null);
    expect(app.running).toBe(true);
    // As the Dock, logging out and shutting down do.
    await app.request('terminate');
    await expect.poll(() => dialog(page)).toBe('Save changes to “Welcome.md”?');
    await page.click('[role="dialog"] button', 'Save All');
    expect(await app.exited).toBe(0);
    expect(readFileSync(path.join(notebook, 'Welcome.md'), 'utf8')).toContain('keep-');
  });

  test('a setting changed right before quitting is there at the next start', async ({ box }) => {
    const [app, page] = await openNotebook(box);
    await page.evaluate(() => localStorage.setItem('puffinote.zoom', '1.1'));
    await app.request('terminate');
    expect(await app.exited).toBe(0);
    const again = box.start().page();
    await ready(again);
    expect(await again.evaluate(() => localStorage.getItem('puffinote.zoom'))).toBe('1.1');
  });

  test('a note is exported as a PDF, as HTML and as an archive, where the user says', async ({ box }) => {
    const [app, page] = await openNotebook(box);
    await openNote(page, 'Welcome');
    const pdf = box.at('Out.pdf');
    await app.answer(pdf);
    await app.clickMenu('shell.exportPdf');
    await expect.poll(() => existsSync(pdf), { timeout: 20_000 }).toBe(true);
    expect(readFileSync(pdf).subarray(0, 5).toString()).toBe('%PDF-');
    expect(await app.shown(), 'the page that is printed never shows').toBe(false);
    const html = box.at('Out.html');
    await app.answer(html);
    await app.clickMenu('shell.exportHtml');
    await expect.poll(() => (existsSync(html) ? readFileSync(html, 'utf8') : '')).toContain('made up');
    const zip = box.at('Out.zip');
    await app.answer(zip);
    await app.clickMenu('shell.downloadNotebook');
    await expect.poll(() => existsSync(zip) && readFileSync(zip).subarray(0, 2).toString()).toBe('PK');
    // Cancelled: nothing is written, and nothing complains.
    await app.clickMenu('shell.exportPdf');
    await expect.poll(async () => (await app.log()).dialogs.length).toBe(4);
    expect((await app.log()).dialogs).toEqual([
      { save: 'Welcome.pdf' },
      { save: 'Welcome.html' },
      { save: 'Notebook.zip' },
      { save: 'Welcome.pdf' },
    ]);
    expect(await page.count('.pn-error')).toBe(0);
  });

  test('an exported PDF has an outline of the note’s headings, each going to its own page', async ({
    box,
  }) => {
    const notebook = notebookIn(box);
    const filler = Array.from(
      { length: 30 },
      (_, i) =>
        `Paragraph ${i + 1} is here to fill the first page with words that wrap onto a second line of text.`,
    );
    writeFileSync(
      path.join(notebook, 'Outline.md'),
      [
        '# Trip plan',
        'The Packing list comes later, on the next page.',
        ...filler,
        '## Packing list',
        '### Shoes & *socks*',
        '## Getting `there`',
        '# Notes',
        'The end.',
      ].join('\n\n'),
    );
    const app = box.start(notebook);
    const page = app.page();
    await ready(page);
    await openNote(page, 'Outline');
    const pdf = box.at('Outline.pdf');
    await app.answer(pdf);
    await app.clickMenu('shell.exportPdf');
    await expect.poll(() => existsSync(pdf), { timeout: 20_000 }).toBe(true);
    const read = spawnSync('xcrun', ['swift', path.join(import.meta.dirname, 'pdfOutline.swift'), pdf], {
      encoding: 'utf8',
    });
    expect(read.stderr).toBe('');
    expect(JSON.parse(read.stdout)).toEqual([
      { title: 'Trip plan', depth: 1, page: 1 },
      // Not the same words in the paragraph under “Trip plan”.
      { title: 'Packing list', depth: 2, page: 2 },
      { title: 'Shoes & socks', depth: 3, page: 2 },
      { title: 'Getting there', depth: 2, page: 2 },
      { title: 'Notes', depth: 1, page: 2 },
    ]);
  });

  test('Check for Updates… says what it found, and the daily check keeps quiet about a skipped version', async ({
    box,
  }) => {
    const app = box.start();
    const file = path.join(box.profile, 'updates.json');
    const prefs = () => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as object) : {});
    const messages = async () => (await app.log()).dialogs.flatMap((d) => d.message ?? []);
    await expect.poll(() => app.loads()).toBe(1);
    await app.clickMenu('app:check-updates');
    await expect.poll(messages).toEqual(['Puffinote couldn’t check for updates.']);
    await app.request('release', '1.0.0');
    await app.clickMenu('app:check-updates');
    await expect.poll(async () => (await messages()).at(-1)).toBe('Puffinote is up to date.');
    await app.request('release', '99.0.0');
    await app.answer('Skip This Version');
    await app.answer(false);
    await app.clickMenu('app:check-updates');
    await expect.poll(async () => (await messages()).at(-1)).toBe('Puffinote 99.0.0 is available.');
    await expect.poll(prefs).toMatchObject({ auto: false, skipped: '99.0.0' });
    await app.request('daily-check');
    await expect.poll(prefs).toMatchObject({ lastCheck: expect.any(Number) });
    expect(await messages()).toHaveLength(3);
    await app.answer('Download');
    await app.clickMenu('app:check-updates');
    await expect
      .poll(async () => (await app.log()).links)
      .toEqual(['https://github.com/gridlocdev/puffinote/releases/tag/v99.0.0']);
  });

  test('the title bar the page draws moves the window and zooms it', async ({ box }) => {
    const [app, page] = await openNotebook(box);
    await page.click('.pn-titlebar');
    await expect.poll(async () => (await app.log()).title_bar).toEqual(['drag']);
    await page.click('.pn-titlebar', null, 2);
    await expect.poll(async () => (await app.log()).title_bar).toEqual(['drag', 'drag', 'double-click']);
    // Controls don't drag.
    await page.click('[role="tree"]');
    expect((await app.log()).title_bar).toHaveLength(3);
  });

  test('a folder moved away is told apart from one on a drive that isn’t there', async ({ box }) => {
    const [, page, notebook] = await openNotebook(box);
    const gone = () =>
      page.evaluate(
        (p) =>
          (
            globalThis as unknown as { puffinoteNative: { folderGone(p: string): Promise<boolean> } }
          ).puffinoteNative.folderGone(p),
        notebook,
      );
    expect(await gone()).toBe(false);
    renameSync(notebook, box.at('Moved'));
    expect(await gone()).toBe(true);
  });
});
