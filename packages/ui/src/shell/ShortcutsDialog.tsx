import { useState } from 'preact/hooks';
import { formatShortcut } from '../commands/shortcut.ts';
import { Dialog, SUBMIT_SHORTCUT } from './Dialog.tsx';
import type { ShellModel } from './shellModel.ts';
import { shortcutGroups } from './shortcutList.ts';

/**
 * Keyboard Shortcuts (PRD §8.3): every command with a shortcut, by menu, filtered by a search box, from the one
 * command catalog. Press a Key listens for a chord and shows the command it runs without running it.
 *
 * While it listens it takes every key, so there are several ways out: Esc, the Stop button, closing the dialog
 * any way (the model lets go of the keyboard on close), 20 seconds without a key, and any error while looking a
 * key up (`listenForKeys`).
 */
export function ShortcutsDialog(props: { readonly model: ShellModel; readonly onClose: () => void }) {
  const { model } = props;
  const catalog = model.menuCatalog;
  const [query, setQuery] = useState('');
  const { listening, found } = model.keyLookup.value;
  const groups = shortcutGroups(catalog, query);
  const q = query.trim().toLowerCase();
  const inDialogs =
    !q || `dialogs ${DIALOG_SUBMIT} ${formatShortcut(SUBMIT_SHORTCUT)}`.toLowerCase().includes(q);
  return (
    <Dialog
      title="Keyboard Shortcuts"
      class="pn-shortcuts"
      onClose={props.onClose}
      onSubmit={props.onClose}
      actions={<button type="submit">Done</button>}
    >
      <div class="pn-shortcuts-find">
        <input
          type="search"
          data-autofocus
          aria-label="Search shortcuts"
          placeholder="Search shortcuts"
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <button type="button" aria-pressed={listening} onClick={() => model.toggleKeyLookup()}>
          {listening ? 'Stop' : 'Press a Key…'}
        </button>
      </div>
      <p class="pn-shortcuts-status" role="status">
        {found ? (
          <>
            <kbd>{found.keys}</kbd>{' '}
            {found.commands.length > 0
              ? `${found.commands.map((c) => `${c.title} (${c.group})`).join(', ')}.`
              : 'No command uses these keys.'}
            {listening ? ' Press another, or Esc to stop.' : ''}
          </>
        ) : listening ? (
          'Press a shortcut to see its command. Nothing runs. Esc stops.'
        ) : (
          ''
        )}
      </p>
      <div class="pn-shortcuts-list">
        {groups.map((g) => (
          <section key={g.group}>
            <h3>{g.group}</h3>
            <ul>
              {g.commands.map((c) => (
                <li key={c.id} class={found?.commands.includes(c) ? 'pn-shortcuts-hit' : undefined}>
                  <span class="pn-shortcuts-title" title={c.description}>
                    {c.title}
                  </span>
                  <kbd>{c.shortcutText}</kbd>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {inDialogs && (
          <section>
            <h3>Dialogs</h3>
            <ul>
              <li>
                <span class="pn-shortcuts-title">{DIALOG_SUBMIT}</span>
                <kbd>{formatShortcut(SUBMIT_SHORTCUT)}</kbd>
              </li>
            </ul>
          </section>
        )}
        {groups.length === 0 && !inDialogs && <p class="pn-shortcuts-none">No shortcut matches.</p>}
      </div>
    </Dialog>
  );
}

/** Not a command: the key every dialog takes for its default button. */
const DIALOG_SUBMIT = 'Press the default button (Save, Done, Rename…)';
