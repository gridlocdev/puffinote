import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isComposingKey, matches, parseShortcut } from '../commands/shortcut.ts';
import type { LinkFields } from '../editor/links.ts';

/** ⌘↵ (Ctrl+Enter off macOS) presses a dialog's default button from any control in it (PRD §13). */
export const SUBMIT_SHORTCUT = parseShortcut('Mod+Enter');

/**
 * A modal dialog: Escape and the backdrop close it; focus moves in, Tab and Shift+Tab cycle through its controls
 * without leaving it, and focus goes back where it was on close. ⌘↵ presses the default (submit) button from any
 * control, as a click would: nothing happens while that button is disabled, destructive, or Cancel.
 */
export function Dialog(props: {
  readonly title?: string;
  readonly onClose: () => void;
  readonly class?: string;
  readonly children: ComponentChildren;
  readonly actions?: ComponentChildren;
  readonly onSubmit?: () => void;
}) {
  const ref = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    // The first control that can take the keyboard: never a disabled button (an empty Trash's Empty Trash…). On a
    // touch screen the dialog itself takes it unless a field asks to, so a sheet opens without the on-screen
    // keyboard over it (PRD §6.5).
    const coarse = coarsePointer();
    const first =
      ref.current?.querySelector<HTMLElement>('[data-autofocus]') ??
      (ref.current ? (coarse ? ref.current : focusables(ref.current)[0]) : undefined);
    first?.focus();
    if (first instanceof HTMLInputElement) {
      const [a, b] = (first.dataset.select ?? '').split(',').map(Number);
      first.setSelectionRange(a || 0, Number.isFinite(b) ? (b as number) : first.value.length);
    }
    // The dialog keeps the keyboard: focus that lands outside it (the browser putting it back on the control
    // that had it before the dialog opened, say) goes back to the control in the dialog that had it last. The
    // check waits a microtask, as closing gives focus back before the dialog leaves the page (Preact redraws on
    // a microtask queued first); by then a closed dialog is gone and lets it be.
    const form = ref.current;
    let last: HTMLElement | null = first ?? null;
    const keep = (e: FocusEvent) => {
      const to = e.target;
      if (!form || !(to instanceof Element)) return;
      if (form.contains(to)) {
        if (to instanceof HTMLElement) last = to;
        return;
      }
      if (to.closest('[role=dialog], [role=alertdialog], [role=menu]')) return;
      queueMicrotask(() => {
        if (!form.isConnected || document.activeElement !== to) return;
        (last?.isConnected ? last : focusables(form)[0])?.focus({ preventScroll: true });
      });
    };
    document.addEventListener('focusin', keep);
    return () => document.removeEventListener('focusin', keep);
  }, []);
  return (
    <div
      class="pn-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div class={`pn-dialog ${props.class ?? ''}`} role="dialog" aria-modal="true" aria-label={props.title}>
        <form
          ref={ref}
          tabIndex={coarsePointer() ? -1 : undefined}
          class="pn-dialog-form"
          onKeyDown={(e) => {
            if (matches(SUBMIT_SHORTCUT, e) && !isComposingKey(e)) {
              e.preventDefault();
              e.stopPropagation();
              const button = ref.current?.querySelector<HTMLButtonElement>('button[type=submit]');
              // Never a destructive default (Move to Trash, Empty Trash) nor a Cancel one: there the key does nothing.
              const safe = button && !button.classList.contains('pn-danger') && !('cancel' in button.dataset);
              if (safe && !button.disabled) ref.current?.requestSubmit(button);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              props.onClose();
            } else if (e.key === 'Tab' && ref.current) {
              const els = focusables(ref.current);
              if (els.length === 0) return;
              const at = els.indexOf(document.activeElement as HTMLElement);
              e.preventDefault();
              els[nextTabStop(els.length, at, e.shiftKey)]!.focus();
            }
          }}
          onSubmit={(e) => {
            e.preventDefault();
            props.onSubmit?.();
          }}
        >
          {props.title && <h2>{props.title}</h2>}
          <div class="pn-dialog-body">{props.children}</div>
          {props.actions && <div class="pn-dialog-actions">{props.actions}</div>}
        </form>
      </div>
    </div>
  );
}

/** Whether the main pointer is a finger. */
function coarsePointer(): boolean {
  return globalThis.matchMedia?.('(pointer: coarse)').matches === true;
}

/** Where Tab (or Shift+Tab, `back`) goes from stop `at` of `count`, wrapping; `at` is -1 when focus is elsewhere. */
export function nextTabStop(count: number, at: number, back: boolean): number {
  if (back) return at <= 0 ? count - 1 : at - 1;
  return at < 0 || at === count - 1 ? 0 : at + 1;
}

/** The controls Tab stops on, in order: enabled, visible, and not taken out of the tab order. */
function focusables(root: HTMLElement): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]'),
  ].filter((el) => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && el.getClientRects().length > 0);
}

export interface PromptOptions {
  readonly title: string;
  readonly label: string;
  readonly value: string;
  /** The part of `value` to select at first (a name without its extension). */
  readonly select?: readonly [number, number];
  readonly confirm: string;
  /**
   * Text shown after the field and added to the answer (a file's extension, which renaming keeps). Typed again
   * at the end of the field, it isn't doubled.
   */
  readonly suffix?: string;
  /** A reason the value can't be accepted, shown under the field; null when it can. Gets the whole answer. */
  readonly validate?: (value: string) => string | null;
}

/** The answer a prompt gives for what is typed in its field: trimmed, with the suffix once at the end. */
export function promptAnswer(typed: string, suffix = ''): string {
  const v = typed.trim();
  if (!suffix || v === '') return v;
  return v.toLowerCase().endsWith(suffix.toLowerCase()) && v.length > suffix.length ? v : v + suffix;
}

/** Ask for one line of text (a name). Resolves null on Cancel. */
export function PromptDialog(props: PromptOptions & { readonly onDone: (value: string | null) => void }) {
  const [value, setValue] = useState(props.value);
  const answer = promptAnswer(value, props.suffix);
  const problem = answer === '' ? '' : (props.validate?.(answer) ?? null);
  const ok = answer !== '' && problem === null;
  return (
    <Dialog
      title={props.title}
      onClose={() => props.onDone(null)}
      onSubmit={() => ok && props.onDone(answer)}
      actions={
        <>
          <button type="button" onClick={() => props.onDone(null)}>
            Cancel
          </button>
          <button type="submit" class="pn-primary" disabled={!ok}>
            {props.confirm}
          </button>
        </>
      }
    >
      <label class="pn-field">
        <span>{props.label}</span>
        <span class="pn-field-row">
          <input
            value={value}
            spellcheck={false}
            autocomplete="off"
            enterkeyhint="done"
            data-autofocus
            data-select={props.select ? props.select.join(',') : undefined}
            aria-invalid={problem ? true : undefined}
            aria-description={props.suffix ? `Ends in ${props.suffix}` : undefined}
            onInput={(e) => setValue((e.target as HTMLInputElement).value)}
          />
          {props.suffix && (
            <span class="pn-field-suffix" aria-hidden="true">
              {props.suffix}
            </span>
          )}
        </span>
      </label>
      {problem && <p class="pn-field-error">{problem}</p>}
    </Dialog>
  );
}

/**
 * A link's text and address (Insert Link and Edit Link… in Rich view, PRD §10.3). The address field takes the
 * keyboard; OK writes the link, and an empty address leaves the text without one.
 */
export function LinkDialog(props: {
  readonly current: LinkFields;
  readonly onDone: (value: LinkFields | null) => void;
}) {
  const [text, setText] = useState(props.current.text);
  const [url, setUrl] = useState(props.current.url);
  const ok = text.trim() !== '' || url.trim() !== '';
  const done = () => ok && props.onDone({ text, url });
  return (
    <Dialog
      title={props.current.url ? 'Edit Link' : 'Insert Link'}
      onClose={() => props.onDone(null)}
      onSubmit={done}
      actions={
        <>
          <button type="button" onClick={() => props.onDone(null)}>
            Cancel
          </button>
          <button type="submit" class="pn-primary" disabled={!ok}>
            OK
          </button>
        </>
      }
    >
      <label class="pn-field">
        <span>Text</span>
        <input
          value={text}
          autocomplete="off"
          enterkeyhint="next"
          data-autofocus={props.current.text === '' ? '' : undefined}
          onInput={(e) => setText((e.target as HTMLInputElement).value)}
        />
      </label>
      <label class="pn-field">
        <span>Address</span>
        <input
          value={url}
          type="url"
          inputMode="url"
          spellcheck={false}
          autocapitalize="off"
          autocomplete="off"
          enterkeyhint="done"
          placeholder="https://"
          data-autofocus={props.current.text === '' ? undefined : ''}
          onInput={(e) => setUrl((e.target as HTMLInputElement).value)}
        />
      </label>
    </Dialog>
  );
}

export interface ConfirmButton {
  readonly label: string;
  readonly value: string;
  readonly kind?: 'primary' | 'danger';
}

export interface ConfirmOptions {
  readonly title: string;
  readonly message: string;
  /** Names listed under the message (the notes a shared picture shows in). */
  readonly list?: readonly string[];
  /** Left to right; the last is the default. Escape answers 'cancel'. */
  readonly buttons: readonly ConfirmButton[];
}

/** Ask a question with a few answers. */
export function ConfirmDialog(props: ConfirmOptions & { readonly onDone: (value: string) => void }) {
  const last = props.buttons[props.buttons.length - 1];
  return (
    <Dialog
      title={props.title}
      class="pn-confirm"
      onClose={() => props.onDone('cancel')}
      onSubmit={() => props.onDone(last?.value ?? 'cancel')}
      actions={props.buttons.map((b) => (
        <button
          key={b.value}
          type={b === last ? 'submit' : 'button'}
          class={b.kind ? `pn-${b.kind}` : undefined}
          data-autofocus={b === last ? '' : undefined}
          data-cancel={b.value === 'cancel' ? '' : undefined}
          onClick={b === last ? undefined : () => props.onDone(b.value)}
        >
          {b.label}
        </button>
      ))}
    >
      <p>{props.message}</p>
      {props.list && props.list.length > 0 && (
        <ul class="pn-confirm-list">
          {props.list.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
