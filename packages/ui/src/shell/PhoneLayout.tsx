import type { Notebook } from '../notebook/notebook.ts';
import { Document, StatusBar } from './DocPane.tsx';
import { Icon } from './Icon.tsx';
import { LibraryNav, NoteList, Popover, scopeTitle } from './LibraryLayout.tsx';
import type { ShellModel } from './shellModel.ts';

/**
 * A phone (PRD §6.5): the library's three columns as screens, one in front at a time, as Notes on iPhone has them.
 * The folders, then a folder's notes, then a note; ‹ and Back (the edge swipe) step back one screen.
 */
export function PhoneLayout({ model, nb }: { readonly model: ShellModel; readonly nb: Notebook }) {
  const view = model.phoneView.value;
  return (
    // A new screen slides in (shell.css); the key starts its animation again.
    <div key={view} class={`pn-phone-screen pn-phone-${view}`}>
      {view === 'folders' && <FoldersScreen model={model} nb={nb} />}
      {view === 'notes' && <NotesScreen model={model} nb={nb} />}
      {view === 'note' && <NoteScreen model={model} nb={nb} />}
    </div>
  );
}

function FoldersScreen({ model, nb }: { readonly model: ShellModel; readonly nb: Notebook }) {
  return (
    <>
      <header class="pn-phone-head">
        <button
          class="pn-phone-notebook"
          aria-haspopup="menu"
          aria-label={`${nb.name}: Recent Notebooks`}
          // A menu is a sheet from the bottom on a phone (shell.css), so it needs no place.
          onClick={() =>
            model.open({ kind: 'menu', x: 0, y: 0, title: 'Recent Notebooks', items: model.notebookMenu(nb) })
          }
        >
          <span class="pn-phone-notebook-name">{nb.name}</span>
          <Icon name="chevron-down" />
        </button>
        <button
          class="pn-icon-button"
          aria-label="Commands"
          title="Commands"
          aria-haspopup="dialog"
          onClick={() => model.open({ kind: 'commands' })}
        >
          <Icon name="ellipsis" />
        </button>
      </header>
      <LibraryNav model={model} nb={nb} />
    </>
  );
}

function NotesScreen({ model, nb }: { readonly model: ShellModel; readonly nb: Notebook }) {
  return (
    <>
      <header class="pn-phone-head">
        <BackButton model={model} label="Folders" />
      </header>
      <NoteList model={model} nb={nb} />
    </>
  );
}

function NoteScreen({ model, nb }: { readonly model: ShellModel; readonly nb: Notebook }) {
  const tab = nb.active.value;
  if (!tab) return null;
  return (
    <>
      <header class="pn-phone-head">
        <BackButton model={model} label={scopeTitle(nb, nb.scope.value)} />
        <button
          class="pn-icon-button"
          aria-pressed={model.session.popover.value === 'outline'}
          aria-label="Outline"
          title="Outline"
          data-popover="outline"
          onClick={() => model.showPanel('outline')}
        >
          <Icon name="list" />
        </button>
        <button
          class="pn-icon-button"
          aria-label="Note Actions"
          title="Note Actions"
          aria-haspopup="menu"
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            model.openNoteMenu(tab, { x: r.right, y: r.bottom });
          }}
        >
          <Icon name="ellipsis" />
        </button>
      </header>
      <main class="pn-shell-main">
        <div class="pn-document">
          <Document key={tab.id} model={model} nb={nb} tab={tab} />
        </div>
        <StatusBar model={model} nb={nb} tab={tab} />
        <Popover model={model} nb={nb} />
      </main>
    </>
  );
}

/** ‹ and the name of the screen it goes back to. */
function BackButton({ model, label }: { readonly model: ShellModel; readonly label: string }) {
  return (
    <button class="pn-phone-back" aria-label={`Back to ${label}`} onClick={() => model.phoneBack()}>
      <Icon name="chevron-left" />
      <span class="pn-phone-back-label">{label}</span>
    </button>
  );
}
