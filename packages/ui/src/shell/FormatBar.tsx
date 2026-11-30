import type { EditorState } from '../editor/editorState.ts';
import { Icon } from './Icon.tsx';
import type { ShellModel } from './shellModel.ts';
import { editorFocused, touch } from './touch.ts';

/*
 * On a touch screen (PRD §6.5): the keyboard bar over the on-screen keyboard while the note has the keyboard, and
 * the Format sheet that Aa shows in the keyboard's place, as Notes on iPhone has them. Every button runs a
 * command from the catalog.
 */

/** A button's command, the icon or text it shows, and its name for a screen reader. */
interface Button {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly text?: string;
}

const BAR: readonly Button[] = [
  { id: 'shell.formatSheet', label: 'Format', text: 'Aa' },
  { id: 'format.task', label: 'Checklist', icon: 'list-checks' },
  { id: 'insert.table', label: 'Table', icon: 'table' },
  { id: 'insert.picture', label: 'Picture', icon: 'paperclip' },
  { id: 'shell.hideKeyboard', label: 'Hide Keyboard', icon: 'check' },
];

const STYLES: readonly Button[] = [
  { id: 'format.h1', label: 'Title' },
  { id: 'format.h2', label: 'Heading' },
  { id: 'format.h3', label: 'Subheading' },
  { id: 'format.paragraph', label: 'Body' },
];

/** Rows of button groups. */
const GROUPS: readonly (readonly (readonly Button[])[])[] = [
  [
    [
      { id: 'format.bold', label: 'Bold', icon: 'bold' },
      { id: 'format.italic', label: 'Italic', icon: 'italic' },
      { id: 'format.strike', label: 'Strikethrough', icon: 'strikethrough' },
      { id: 'format.highlight', label: 'Highlight', icon: 'highlighter' },
    ],
    [
      { id: 'format.code', label: 'Inline Code', icon: 'code' },
      { id: 'format.link', label: 'Link', icon: 'link' },
    ],
  ],
  [
    [
      { id: 'format.bulletList', label: 'Bulleted List', icon: 'list' },
      { id: 'format.task', label: 'Checklist', icon: 'list-checks' },
      { id: 'format.numberedList', label: 'Numbered List', icon: 'list-ordered' },
    ],
    [
      { id: 'format.outdent', label: 'Outdent', icon: 'list-indent-decrease' },
      { id: 'format.indent', label: 'Indent', icon: 'list-indent-increase' },
    ],
    [{ id: 'format.quote', label: 'Blockquote', icon: 'text-quote' }],
  ],
];

/** A tap that doesn't take the keyboard from the note. */
const keepFocus = (e: Event) => e.preventDefault();

/** The keyboard bar and the Format sheet under the note in front. */
export function FormatControls({
  model,
  state,
}: {
  readonly model: ShellModel;
  readonly state: EditorState;
}) {
  if (!touch.value) return null;
  if (model.formatSheet.value) return <FormatSheet model={model} state={state} />;
  if (!editorFocused.value) return null;
  const run = (id: string) => model.menuCatalog.run(id);
  return (
    <div class="pn-keyboard-bar" role="toolbar" aria-label="Formatting">
      {BAR.map((b) => (
        <button
          key={b.id}
          aria-label={b.label}
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={() => run(b.id)}
        >
          {b.text ? <span class="pn-keyboard-bar-text">{b.text}</span> : <Icon name={b.icon!} />}
        </button>
      ))}
    </div>
  );
}

function FormatSheet({ model, state }: { readonly model: ShellModel; readonly state: EditorState }) {
  // Follow the caret and the text, so the style in use stays marked.
  void state.selection.value;
  void state.version.value;
  const catalog = model.menuCatalog;
  const run = (id: string) => catalog.run(id);
  const pressed = (id: string) => catalog.get(id)?.active?.() ?? false;
  return (
    <section class="pn-format-sheet" aria-label="Format">
      <header>
        <h2>Format</h2>
        <button class="pn-format-close" aria-label="Close" onClick={() => model.closeFormatSheet(true)}>
          <Icon name="x" />
        </button>
      </header>
      <div class="pn-format-styles" role="group" aria-label="Style">
        {STYLES.map((b) => (
          <button
            key={b.id}
            class={`pn-format-style-${b.id.slice('format.'.length)}`}
            aria-pressed={pressed(b.id)}
            // The style in use stays: Title on a title doesn't take it off, as a heading key would.
            onClick={() => pressed(b.id) || run(b.id)}
          >
            {b.label}
          </button>
        ))}
      </div>
      {GROUPS.map((row, i) => (
        <div key={i} class="pn-format-row">
          {row.map((group, j) => (
            <div key={j} class="pn-format-group" role="group">
              {group.map((b) => (
                <button key={b.id} aria-label={b.label} title={b.label} onClick={() => run(b.id)}>
                  <Icon name={b.icon!} />
                </button>
              ))}
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
