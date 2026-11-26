import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommandCatalog, type CommandSpec } from '../src/commands/command.ts';
import { eventShortcut, formatShortcut, isMac, type ShortcutEvent } from '../src/commands/shortcut.ts';
import { ShellModel } from '../src/shell/shellModel.ts';
import { LISTEN_IDLE_MS, listsShortcut, lookUpKey } from '../src/commands/keyLookup.ts';
import { shortcutGroups } from '../src/shell/shortcutList.ts';

function ev(key: string, code: string, mods: Partial<ShortcutEvent> = {}): ShortcutEvent {
  return {
    key,
    code,
    metaKey: mods.metaKey ?? false,
    ctrlKey: mods.ctrlKey ?? false,
    altKey: mods.altKey ?? false,
    shiftKey: mods.shiftKey ?? false,
  };
}

const spec = (id: string, over: Partial<CommandSpec>): CommandSpec => ({
  id,
  title: id,
  description: '',
  group: 'Edit',
  run: () => {},
  ...over,
});

const catalog = new CommandCatalog([
  spec('bold', { group: 'Format', shortcut: 'mod+b', description: 'Make the selection bold.' }),
  spec('zoomIn', { group: 'View', shortcut: 'mod+=', alternates: ['mod++'] }),
  spec('palette', { group: 'Go', shortcut: 'mod+k', hidden: true }),
  spec('gone', { group: 'File', shortcut: 'mod+j', hidden: true, enabled: () => false }),
  spec('noKeys', { group: 'File' }),
  spec('shortcuts', { group: 'Help', shortcut: 'mod+shift+/' }),
]);

describe('eventShortcut', () => {
  it('writes a pressed chord the way the catalog does', () => {
    expect(formatShortcut(eventShortcut(ev('b', 'KeyB', { metaKey: true }), true)!, true)).toBe('⌘B');
    expect(
      formatShortcut(eventShortcut(ev('?', 'Slash', { metaKey: true, shiftKey: true }), true)!, true),
    ).toBe('⇧⌘/');
    expect(formatShortcut(eventShortcut(ev('ArrowUp', 'ArrowUp', { altKey: true }), false)!, false)).toBe(
      'Alt+Up',
    );
    // ⌥⌘L types ¬ on a Mac: the physical key.
    expect(formatShortcut(eventShortcut(ev('¬', 'KeyL', { metaKey: true, altKey: true }), true)!, true)).toBe(
      '⌥⌘L',
    );
  });

  it('waits on a modifier pressed alone', () => {
    expect(eventShortcut(ev('Meta', 'MetaLeft', { metaKey: true }), true)).toBeNull();
    expect(eventShortcut(ev('Shift', 'ShiftLeft', { shiftKey: true }), true)).toBeNull();
  });
});

describe('Keyboard Shortcuts list', () => {
  it('lists commands with a shortcut, hidden ones only when they work, in menu order', () => {
    expect(shortcutGroups(catalog, '').map((g) => [g.group, g.commands.map((c) => c.id)])).toEqual([
      ['Format', ['bold']],
      ['View', ['zoomIn']],
      ['Go', ['palette']],
      ['Help', ['shortcuts']],
    ]);
  });

  it('searches titles, descriptions and keys', () => {
    expect(shortcutGroups(catalog, 'selection bold').flatMap((g) => g.commands.map((c) => c.id))).toEqual([
      'bold',
    ]);
    expect(shortcutGroups(catalog, 'nothing like this')).toEqual([]);
  });
});

describe('lookUpKey', () => {
  it('names the command a chord runs, by an alternate too, without running it', () => {
    const r = lookUpKey(catalog, ev('+', 'Equal', { metaKey: true, shiftKey: true }), true);
    expect(r.kind === 'found' && [r.keys, r.commands.map((c) => c.id)]).toEqual(['⇧⌘=', ['zoomIn']]);
    const bold = lookUpKey(catalog, ev('b', 'KeyB', { metaKey: true }), true);
    expect(bold.kind === 'found' && bold.commands.map((c) => c.id)).toEqual(['bold']);
  });

  it('says so when no listed command uses the keys', () => {
    const r = lookUpKey(catalog, ev('j', 'KeyJ', { metaKey: true }), true);
    expect(r).toEqual({ kind: 'found', keys: '⌘J', commands: [] });
  });

  it('stops on Escape, with or without modifiers, and waits on a lone modifier', () => {
    expect(lookUpKey(catalog, ev('Escape', 'Escape'), true)).toEqual({ kind: 'stop' });
    expect(lookUpKey(catalog, ev('Escape', 'Escape', { metaKey: true, shiftKey: true }), true)).toEqual({
      kind: 'stop',
    });
    expect(lookUpKey(catalog, ev('Alt', 'AltLeft', { altKey: true }), true)).toEqual({ kind: 'wait' });
  });
});

describe('Keyboard Shortcuts command', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('opens the dialog, and menu commands wait while it listens for a key', () => {
    // Press a Key listens on the page; an EventTarget stands in for it.
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    const m = new ShellModel();
    expect(m.menuCatalog.run('help.shortcuts')).toBe(true);
    expect(m.overlay.value).toEqual({ kind: 'shortcuts' });
    m.toggleKeyLookup();
    expect(m.keyLookup.value.listening).toBe(true);
    expect(m.menuCatalog.run('view.zoomIn')).toBe(false);
    // Node has no KeyboardEvent: an Event carrying its fields.
    const key = (init: Partial<ShortcutEvent>) => {
      const e = Object.assign(new Event('keydown', { cancelable: true }), ev('', ''), init);
      page.dispatchEvent(e);
      return e;
    };
    // A key is looked up, not run, and goes no further.
    const zoom = key({ key: '=', code: 'Equal', [isMac ? 'metaKey' : 'ctrlKey']: true });
    expect(zoom.defaultPrevented).toBe(true);
    expect(m.keyLookup.value.found?.commands.map((c) => c.id)).toContain('view.zoomIn');
    // Esc stops listening and keeps what was found on show.
    key({ key: 'Escape', code: 'Escape' });
    expect(m.keyLookup.value.listening).toBe(false);
    expect(m.keyLookup.value.found).not.toBeNull();
    expect(key({ key: 'b', code: 'KeyB', metaKey: true }).defaultPrevented).toBe(false);
    m.toggleKeyLookup();
    expect(m.keyLookup.value.listening).toBe(true);
    // Closing the dialog, however it happens, lets go of the keyboard.
    m.close();
    expect(m.keyLookup.value).toEqual({ listening: false, found: null });
    expect(m.menuCatalog.run('view.zoomIn')).toBe(true);
  });

  it('stops listening on its own after a quiet spell, and each key starts the wait again', () => {
    vi.useFakeTimers();
    try {
      const page = new EventTarget();
      vi.stubGlobal('window', page);
      const m = new ShellModel();
      m.open({ kind: 'shortcuts' });
      m.toggleKeyLookup();
      const key = () => {
        const e = Object.assign(
          new Event('keydown', { cancelable: true }),
          ev('b', 'KeyB', { metaKey: true }),
        );
        page.dispatchEvent(e);
        return e;
      };
      vi.advanceTimersByTime(LISTEN_IDLE_MS - 1);
      expect(m.keyLookup.value.listening).toBe(true);
      // A key restarts the wait.
      expect(key().defaultPrevented).toBe(true);
      vi.advanceTimersByTime(LISTEN_IDLE_MS - 1);
      expect(m.keyLookup.value.listening).toBe(true);
      vi.advanceTimersByTime(1);
      expect(m.keyLookup.value.listening).toBe(false);
      expect(m.overlay.value).toEqual({ kind: 'shortcuts' });
      expect(m.menuCatalog.run('view.zoomIn')).toBe(true);
      // The listener is gone: the next key goes on to the app.
      expect(key().defaultPrevented).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets go of the keyboard when looking a key up fails, so keys reach the app again', () => {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const m = new ShellModel();
    m.open({ kind: 'shortcuts' });
    vi.spyOn(m.menuCatalog, 'allForEvent').mockImplementation(() => {
      throw new Error('broken lookup');
    });
    m.toggleKeyLookup();
    const key = () => {
      const e = Object.assign(new Event('keydown', { cancelable: true }), ev('b', 'KeyB', { metaKey: true }));
      page.dispatchEvent(e);
      return e;
    };
    key();
    expect(logged).toHaveBeenCalled();
    expect(m.keyLookup.value.listening).toBe(false);
    expect(m.menuCatalog.run('view.zoomIn')).toBe(true);
    // The listener is gone: the next key goes on to the app.
    expect(key().defaultPrevented).toBe(false);
  });

  it('lists every shell and editor shortcut, and a single-file window leaves out the notebook ones', () => {
    const all = new ShellModel().menuCatalog;
    const listed = all.all.filter((c) => listsShortcut(all, c)).map((c) => c.id);
    expect(listed).toEqual(
      expect.arrayContaining(['shell.commandMenu', 'shell.save', 'format.bold', 'help.shortcuts']),
    );
    const single = new ShellModel({ singleFile: true }).menuCatalog;
    const singleListed = single.all.filter((c) => listsShortcut(single, c)).map((c) => c.id);
    expect(singleListed).not.toContain('shell.quickOpen');
    expect(singleListed).toContain('help.shortcuts');
  });
});
