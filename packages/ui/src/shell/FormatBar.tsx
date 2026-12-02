import type { EditorState } from '../editor/editorState.ts';
import { Icon } from './Icon.tsx';
import type { ShellModel } from './shellModel.ts';
import { editorFocused, short, touch } from './touch.ts';

/*
 * On a touch screen (PRD §6.5): the keyboard bar over the on-screen keyboard while the note has the keyboard, and
 * the Format sheet that Aa shows in the keyboard's place, as Notes on iPhone has them. With little of the page
 * showing (an iPad mini or a phone on its side, with the keyboard up), the bar holds every format button in one
 * row that scrolls sideways instead, as Obsidian's does. Every button runs a command from the catalog.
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

/** The one row, by group: the styles, then the Format sheet's buttons, then what the keyboard bar inserts. */
const STRIP: readonly (readonly Button[])[] = [
  [
    { id: 'format.h1', label: 'Title', icon: 'heading-1' },
    { id: 'format.h2', label: 'Heading', icon: 'heading-2' },
    { id: 'format.h3', label: 'Subheading', icon: 'heading-3' },
    { id: 'format.paragraph', label: 'Body', icon: 'pilcrow' },
  ],
  ...GROUPS.flat(),
  [
    { id: 'insert.table', label: 'Table', icon: 'table' },
    { id: 'insert.picture', label: 'Picture', icon: 'paperclip' },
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
  // The OS has the keyboard bar's buttons over its keys: only Aa's sheet is the page's to show.
  if (model.host.keyboardBar)
    return model.formatSheet.value ? <FormatSheet model={model} state={state} /> : null;
  if (short.value && (model.formatSheet.value || editorFocused.value)) {
    return <FormatStrip model={model} state={state} />;
  }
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

/** Every format button in one row over the keyboard, for when the Format sheet and the note don't both fit. */
function FormatStrip({ model, state }: { readonly model: ShellModel; readonly state: EditorState }) {
  // Follow the caret and the text, so the style in use stays marked.
  void state.selection.value;
  void state.version.value;
  const catalog = model.menuCatalog;
  const pressed = (id: string) => catalog.get(id)?.active?.() ?? false;
  const run = (id: string) => {
    // The style in use stays, as on the Format sheet.
    if (id.startsWith('format.h') || id === 'format.paragraph') {
      if (!pressed(id)) catalog.run(id);
    } else catalog.run(id);
  };
  // A sheet left open from a taller window (turned on its side) closes into the keyboard; otherwise ✓ puts the
  // keyboard away.
  const sheet = model.formatSheet.value;
  return (
    <div class="pn-keyboard-bar pn-format-strip" role="toolbar" aria-label="Formatting">
      <div class="pn-format-strip-scroll">
        {STRIP.map((group, i) => (
          <div key={i} class="pn-format-strip-group" role="group">
            {group.map((b) => (
              <button
                key={b.id}
                aria-label={b.label}
                title={b.label}
                aria-pressed={STYLES.some((s) => s.id === b.id) ? pressed(b.id) : undefined}
                onPointerDown={keepFocus}
                onMouseDown={keepFocus}
                onClick={() => run(b.id)}
              >
                <Icon name={b.icon!} />
              </button>
            ))}
          </div>
        ))}
      </div>
      {sheet ? (
        <button aria-label="Close" onClick={() => model.closeFormatSheet(true)}>
          <Icon name="x" />
        </button>
      ) : (
        <button
          aria-label="Hide Keyboard"
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={() => catalog.run('shell.hideKeyboard')}
        >
          <Icon name="check" />
        </button>
      )}
    </div>
  );
}
