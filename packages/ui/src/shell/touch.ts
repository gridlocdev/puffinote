/**
 * Phones and touch screens (PRD §6.5): the phone width, the long press that opens a context menu, and the
 * on-screen keyboard. A mouse or pen never starts a gesture here; it keeps its clicks and right-clicks.
 */
import { computed, signal, type ReadonlySignal } from '@preact/signals';
import { after } from '../schedule.ts';

/** This narrow or narrower is a phone: the library one screen at a time (PRD §6.5). Matches shell.css. */
export const PHONE_QUERY = '(max-width: 640px)';
/**
 * This narrow or narrower, and wider than a phone, is an iPad upright (or an iPad mini either way up but wide):
 * too narrow for the sidebar and a note side by side, so a note picked with a finger tucks the sidebar away
 * (PRD §6.5). An iPad on its side and a 13-inch iPad keep both.
 */
export const COMPACT_QUERY = '(max-width: 1000px)';
/** A screen worked with a finger, with no mouse or trackpad: a phone or an iPad on its own. */
export const TOUCH_QUERY = '(hover: none) and (pointer: coarse)';
/**
 * How much larger a note's text is on a touch screen, on top of the user's zoom: 18 px body text instead of 16,
 * since a phone is read further from the eye than its size suggests (PRD §6.5).
 */
export const TOUCH_TEXT_SCALE = 1.125;
/** How long a finger rests on something before its menu opens. */
export const LONG_PRESS_MS = 500;
/** How far a finger moves before it is a scroll rather than a long press. */
export const SLOP_PX = 10;
/** A visual viewport this much shorter than the window means the keyboard is up, not just a browser bar. */
export const KEYBOARD_MIN_PX = 100;
/**
 * Less of the page than this showing (an iPad mini or a phone on its side, with the keyboard up) leaves no room
 * for the Format sheet and the note, so the keyboard bar holds every format button in one row (PRD §6.5).
 */
export const SHORT_PX = 420;

function watch(query: string): ReadonlySignal<boolean> {
  const matches = signal(false);
  if (typeof matchMedia !== 'function') return matches;
  const media = matchMedia(query);
  matches.value = media.matches;
  media.addEventListener('change', (e) => (matches.value = e.matches));
  return matches;
}

/** True while the window is phone width. */
export const phone: ReadonlySignal<boolean> = watch(PHONE_QUERY);

/** True while the window is compact width or narrower (a phone included). */
export const compact: ReadonlySignal<boolean> = watch(COMPACT_QUERY);

/** True while the window is taller than it is wide: an iPad or a phone held upright. */
export const portrait: ReadonlySignal<boolean> = watch('(orientation: portrait)');

/** Whether the window is phone width now (asked afresh, without subscribing). */
export function narrowScreen(): boolean {
  return typeof matchMedia === 'function' && matchMedia(PHONE_QUERY).matches;
}

/** The note's text input, which takes the keyboard. */
const EDITOR_INPUT = '.pn-shell-main .pn-input';

function watchFocus(selector: string): ReadonlySignal<boolean> {
  const focused = signal(false);
  if (typeof document === 'undefined') return focused;
  const update = () => (focused.value = !!(document.activeElement as Element | null)?.matches(selector));
  document.addEventListener('focusin', update);
  document.addEventListener('focusout', update);
  return focused;
}

/** True while the note's text input has the keyboard. */
export const editorFocused: ReadonlySignal<boolean> = watchFocus(EDITOR_INPUT);

/** Whether the page is on a phone-width or touch screen now (asked afresh, without subscribing). */
export function touchScreen(): boolean {
  return narrowScreen() || (typeof matchMedia === 'function' && matchMedia(TOUCH_QUERY).matches);
}

/** True while the screen is worked with a finger. */
export const touch: ReadonlySignal<boolean> = watch(TOUCH_QUERY);

/** Whether a finger that started at (x0, y0) and is now at (x, y) has moved far enough to be a scroll. */
export function movedPast(x0: number, y0: number, x: number, y: number): boolean {
  return Math.hypot(x - x0, y - y0) >= SLOP_PX;
}

/**
 * A finger held still on something opens its context menu, as a right-click does: iOS sends no `contextmenu`
 * for a long press, so this sends one at the finger. The click the lifting finger makes next is swallowed, so
 * it doesn't press whatever the menu put under it. Android sends its own `contextmenu`; then this one stands
 * down. Returns a function that stops.
 */
export function followLongPress(target: EventTarget = document): () => void {
  let press: { id: number; x: number; y: number; el: Element; stop: () => void } | null = null;
  let fired = false;
  let swallow = false;

  const cancel = () => {
    press?.stop();
    press = null;
  };
  const down = (e: Event) => {
    const p = e as PointerEvent;
    cancel();
    fired = false;
    swallow = false;
    if (p.pointerType !== 'touch' || !p.isPrimary || !(p.target instanceof Element)) return;
    const el = p.target;
    const at = { x: p.clientX, y: p.clientY };
    press = {
      id: p.pointerId,
      ...at,
      el,
      stop: after(LONG_PRESS_MS, () => {
        press = null;
        fired = true;
        swallow = true;
        el.dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }),
        );
      }),
    };
  };
  const move = (e: Event) => {
    const p = e as PointerEvent;
    if (press && p.pointerId === press.id && movedPast(press.x, press.y, p.clientX, p.clientY)) cancel();
  };
  const up = (e: Event) => {
    if (press && (e as PointerEvent).pointerId === press.id) cancel();
  };
  const menu = (e: Event) => {
    if (!e.isTrusted) return;
    // The system's own long-press menu (Android): it opens the menu, so this press doesn't, and a second one
    // after this one's is dropped.
    if (fired) {
      e.preventDefault();
      e.stopImmediatePropagation();
    } else if (press) {
      cancel();
      swallow = true;
    }
  };
  const click = (e: Event) => {
    if (!swallow) return;
    swallow = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const listeners: [string, (e: Event) => void][] = [
    ['pointerdown', down],
    ['pointermove', move],
    ['pointerup', up],
    ['pointercancel', cancel],
    ['contextmenu', menu],
    ['click', click],
  ];
  for (const [type, fn] of listeners) target.addEventListener(type, fn, true);
  return () => {
    cancel();
    for (const [type, fn] of listeners) target.removeEventListener(type, fn, true);
  };
}

/** The height of the part of the page still showing, in px, kept by `followKeyboard`. */
const frameHeight = signal(typeof innerHeight === 'number' ? innerHeight : 1000);

/** True while so little of the page shows that the format buttons fit only as one row (`SHORT_PX`). */
export const short: ReadonlySignal<boolean> = computed(() => frameHeight.value < SHORT_PX);

export interface Frame {
  /** The height of the part of the page still showing, in px. */
  readonly height: number;
  /** How far down the page that part starts, in px. */
  readonly top: number;
  /** Whether the on-screen keyboard is up. */
  readonly keyboard: boolean;
}

/** The frame the app fills, from the window's height and the visual viewport (null when there is none). */
export function frameOf(
  windowHeight: number,
  viewport: { readonly height: number; readonly pageTop: number } | null,
): Frame {
  if (!viewport) return { height: windowHeight, top: 0, keyboard: false };
  return {
    height: viewport.height,
    top: viewport.pageTop,
    keyboard: windowHeight - viewport.height >= KEYBOARD_MIN_PX,
  };
}

/**
 * The on-screen keyboard covers the bottom of the page without resizing it, so the app sizes itself to the part
 * still showing: this keeps `--pn-frame-height` and `--pn-frame-top` on the root element in step with the visual
 * viewport, and `data-keyboard` set while the keyboard is up. Returns a function that stops.
 */
export function followKeyboard(): () => void {
  const viewport = typeof visualViewport === 'object' ? visualViewport : null;
  if (!viewport) return () => undefined;
  const root = document.documentElement;
  const update = () => {
    const frame = frameOf(innerHeight, viewport);
    frameHeight.value = frame.height;
    root.style.setProperty('--pn-frame-height', `${frame.height}px`);
    root.style.setProperty('--pn-frame-top', `${frame.top}px`);
    if (frame.keyboard) root.dataset.keyboard = '';
    else delete root.dataset.keyboard;
  };
  update();
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  return () => {
    viewport.removeEventListener('resize', update);
    viewport.removeEventListener('scroll', update);
    root.style.removeProperty('--pn-frame-height');
    root.style.removeProperty('--pn-frame-top');
    delete root.dataset.keyboard;
  };
}
