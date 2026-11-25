import { after, type Cancel } from '../schedule.ts';
import type { Command, CommandCatalog } from './command.ts';
import { eventShortcut, formatShortcut, isMac, type ShortcutEvent } from './shortcut.ts';

/** How long Press a Key listens without a key before it stops on its own, so it can never keep the keyboard. */
export const LISTEN_IDLE_MS = 20_000;

/**
 * Whether Keyboard Shortcuts lists `c`: it has a shortcut, and it isn't hidden, or it is hidden but works (⌘K
 * itself). A single-file window's hidden notebook commands don't work there, so they aren't listed.
 */
export function listsShortcut(catalog: CommandCatalog, c: Command): boolean {
  return !!c.shortcutKey && (!c.hidden || catalog.isEnabled(c));
}

/** The keys pressed, as the app writes them, and the listed commands they run (none: no command uses them). */
export interface FoundKey {
  readonly keys: string;
  readonly commands: readonly Command[];
}

/** What a key pressed while Press a Key listens does. */
export type KeyLookup =
  /** Escape: stop listening (the way out that always works). */
  | { readonly kind: 'stop' }
  /** A modifier on its own: wait for the rest of the chord. */
  | { readonly kind: 'wait' }
  | ({ readonly kind: 'found' } & FoundKey);

export function lookUpKey(catalog: CommandCatalog, e: ShortcutEvent, mac = isMac): KeyLookup {
  if (e.key === 'Escape' || e.code === 'Escape') return { kind: 'stop' };
  const pressed = eventShortcut(e, mac);
  if (!pressed) return { kind: 'wait' };
  return {
    kind: 'found',
    keys: formatShortcut(pressed, mac),
    commands: catalog.allForEvent(e, mac).filter((c) => listsShortcut(catalog, c)),
  };
}

/**
 * Press a Key: take every key on the page and report the command it would run, running nothing. The key goes
 * nowhere else, not to the note, a dialog or a menu-bar shortcut. Because it holds the whole keyboard it has ways
 * out that don't depend on anything else working: Esc, `idleMs` without a key, and any error while looking a key
 * up all stop it and call `onStop`. The returned function stops it quietly (the dialog closed).
 */
export function listenForKeys(
  catalog: CommandCatalog,
  onFound: (found: FoundKey) => void,
  onStop: () => void,
  idleMs = LISTEN_IDLE_MS,
): Cancel {
  let done = false;
  const remove = () => {
    done = true;
    idle();
    window.removeEventListener('keydown', onKey, { capture: true });
  };
  const finish = () => {
    if (done) return;
    remove();
    onStop();
  };
  let idle = after(idleMs, finish);
  function onKey(e: KeyboardEvent): void {
    // First, so the key goes nowhere else whatever happens next.
    e.preventDefault();
    e.stopImmediatePropagation();
    idle();
    try {
      const r = lookUpKey(catalog, e);
      if (r.kind === 'stop') return finish();
      idle = after(idleMs, finish);
      if (r.kind === 'found') onFound({ keys: r.keys, commands: r.commands });
    } catch (err) {
      console.error('Press a Key: looking up a key failed', err);
      finish();
    }
  }
  window.addEventListener('keydown', onKey, { capture: true });
  return () => {
    if (!done) remove();
  };
}
