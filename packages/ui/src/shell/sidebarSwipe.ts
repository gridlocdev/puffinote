/**
 * Swipes for the sidebar on an iPad (PRD §6.5), as Bear has them: a finger swiped left across the sidebar (or the
 * rail, the Library's folders and note list, or the note) hides it, and one swiped right across the note or the
 * rail, or in from the screen's left edge, brings it back. Something under the finger that can still scroll that
 * way (a long line) scrolls instead, a finger on a tab drags the tab, and one on the caret or the selection
 * moves it. A sidebar tucked away for a note holds a Back entry, so the edge
 * there is Back's: the iOS app's edge swipe and Safari's take it, and this leaves it to them. A phone has its own
 * screens and Back. On a Mac's trackpad, two fingers swiped sideways do the same, with the same rules
 * (`followTrackpadSwipe`).
 */
import type { ShellModel } from './shellModel.ts';
import { editorFocused, LONG_PRESS_MS, movedPast, phone } from './touch.ts';

/** How far a finger travels sideways before it is a swipe. */
export const SWIPE_PX = 50;
/** How close to the screen's left edge a swipe starts to bring the sidebar back. */
export const EDGE_PX = 24;

/** Where a finger came down: on the sidebar, the rail, the note (its tabs, page and status bar), or anywhere else. */
export type SwipeZone = 'sidebar' | 'rail' | 'note' | 'other';

export interface SwipeInput {
  /** How far the finger has moved since it came down, in px. */
  readonly dx: number;
  readonly dy: number;
  /** Where it came down, from the window's left edge, in px. */
  readonly startX: number;
  readonly zone: SwipeZone;
  /** Whether the sidebar shows now. */
  readonly shown: boolean;
  /** Whether a picked note tucked it away, so the left edge belongs to Back. */
  readonly tucked: boolean;
  /** Whether something under the finger can still scroll its content left (a finger moving right) or right. */
  readonly scrollsLeft?: boolean;
  readonly scrollsRight?: boolean;
}

/** What a finger's travel so far does to the sidebar, if anything. */
export function swipeAction(s: SwipeInput): 'hide' | 'show' | null {
  // Mostly sideways and far enough: a scroll down the tree that drifts is not a swipe.
  if (Math.abs(s.dx) < SWIPE_PX || Math.abs(s.dx) < 2 * Math.abs(s.dy)) return null;
  if (s.dx < 0) return s.shown && s.zone !== 'other' && !s.scrollsRight ? 'hide' : null;
  if (s.shown || s.scrollsLeft) return null;
  if (s.zone === 'rail') return 'show';
  if (s.startX <= EDGE_PX) return s.tucked ? null : 'show';
  return s.zone === 'note' ? 'show' : null;
}

/** What a finger landing on `el` would drag or type in instead of swiping: a tab drags to a new place in the strip. */
const NOT_A_SWIPE = 'input, textarea, select, [contenteditable="true"], .pn-resizer, [role="tab"]';

/** How far from the caret or the selection a finger still lands on it: iOS grabs either within about a finger's width. */
export const CARET_REACH_PX = 22;

/**
 * Whether a finger at (x, y) lands on the note's caret or selection while it has the keyboard: iOS drags the caret
 * or a selection handle from there, not the sidebar.
 */
function onCaretOrSelection(x: number, y: number): boolean {
  if (!editorFocused.peek()) return false;
  const marks = document.querySelectorAll('.pn-shell-main .pn-caret, .pn-shell-main .pn-selection-rect');
  for (const mark of marks) {
    const r = mark.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (
      x >= r.left - CARET_REACH_PX &&
      x <= r.right + CARET_REACH_PX &&
      y >= r.top - CARET_REACH_PX &&
      y <= r.bottom + CARET_REACH_PX
    ) {
      return true;
    }
  }
  return false;
}

function zoneOf(el: Element): SwipeZone {
  if (el.closest('.pn-sidebar, .pn-library, .pn-notes')) return 'sidebar';
  if (el.closest('.pn-rail')) return 'rail';
  return el.closest('.pn-shell-main') ? 'note' : 'other';
}

/** Which ways something from `el` up can still scroll sideways, so a swipe there scrolls it instead. */
function sideScroll(el: Element): { scrollsLeft: boolean; scrollsRight: boolean } {
  let scrollsLeft = false;
  let scrollsRight = false;
  for (let at: Element | null = el; at; at = at.parentElement) {
    if (at.scrollWidth <= at.clientWidth + 1) continue;
    const overflow = getComputedStyle(at).overflowX;
    if (overflow !== 'auto' && overflow !== 'scroll') continue;
    if (at.scrollLeft > 0) scrollsLeft = true;
    if (at.scrollLeft + at.clientWidth < at.scrollWidth - 1) scrollsRight = true;
  }
  return { scrollsLeft, scrollsRight };
}

/** How far two fingers travel sideways on a trackpad, in wheel pixels, before it is a swipe. */
export const TRACKPAD_PX = 120;
/** A pause this long between wheel events ends one trackpad gesture (and its momentum). */
export const TRACKPAD_GAP_MS = 250;

export interface TrackpadGesture {
  /** Wheel travel so far: positive deltaX is fingers moving left. */
  readonly deltaX: number;
  readonly deltaY: number;
  readonly zone: SwipeZone;
  readonly scrollsLeft: boolean;
  readonly scrollsRight: boolean;
}

/**
 * What a trackpad gesture's travel so far does to the sidebar: fingers moving left hide it, as a finger does on
 * an iPad, and right brings it back. There is no screen edge on a trackpad, so bringing it back needs the note
 * or the rail under the pointer.
 */
export function trackpadAction(g: TrackpadGesture, shown: boolean): 'hide' | 'show' | null {
  const scale = SWIPE_PX / TRACKPAD_PX;
  return swipeAction({
    dx: -g.deltaX * scale,
    dy: -g.deltaY * scale,
    startX: Number.POSITIVE_INFINITY,
    zone: g.zone,
    shown,
    tucked: false,
    scrollsLeft: g.scrollsLeft,
    scrollsRight: g.scrollsRight,
  });
}

/** Starts two-finger trackpad swipes for the sidebar on this page. Returns a function that stops. */
export function followTrackpadSwipe(model: ShellModel, target: EventTarget = document): () => void {
  let gesture: (TrackpadGesture & { at: number; done: boolean }) | null = null;
  const wheel = (e: Event) => {
    const w = e as WheelEvent;
    // A pinch (ctrlKey), a shifted mouse wheel or a line-stepping wheel is not a swipe.
    if (w.ctrlKey || w.shiftKey || w.deltaMode !== 0 || !(w.target instanceof Element)) return;
    if (!gesture || w.timeStamp - gesture.at > TRACKPAD_GAP_MS) {
      gesture = { deltaX: 0, deltaY: 0, zone: zoneOf(w.target), ...sideScroll(w.target), at: 0, done: false };
    }
    gesture = {
      ...gesture,
      deltaX: gesture.deltaX + w.deltaX,
      deltaY: gesture.deltaY + w.deltaY,
      at: w.timeStamp,
    };
    if (gesture.done) return;
    const nb = model.notebook.peek();
    if (!nb || phone.peek() || model.host.singleFile || model.overlay.peek()) return;
    const action = trackpadAction(gesture, model.panelShown(nb));
    if (!action) return;
    // The rest of this gesture, its momentum included, does nothing more.
    gesture = { ...gesture, done: true };
    model.toggleSidebar();
  };
  target.addEventListener('wheel', wheel, { capture: true, passive: true });
  return () => target.removeEventListener('wheel', wheel, true);
}

/** Starts the sidebar's swipes on this page. Returns a function that stops. */
export function followSidebarSwipe(model: ShellModel, target: EventTarget = document): () => void {
  let start: {
    x: number;
    y: number;
    at: number;
    zone: SwipeZone;
    scroll: { scrollsLeft: boolean; scrollsRight: boolean };
    moved: boolean;
  } | null = null;

  const down = (e: Event) => {
    const t = e as TouchEvent;
    start = null;
    if (t.touches.length !== 1 || !(t.target instanceof Element) || t.target.closest(NOT_A_SWIPE)) return;
    const touch = t.touches[0]!;
    if (onCaretOrSelection(touch.clientX, touch.clientY)) return;
    start = {
      x: touch.clientX,
      y: touch.clientY,
      at: e.timeStamp,
      zone: zoneOf(t.target),
      scroll: sideScroll(t.target),
      moved: false,
    };
  };
  const move = (e: Event) => {
    const t = e as TouchEvent;
    if (!start || t.touches.length !== 1) return;
    const touch = t.touches[0]!;
    if (!start.moved) {
      if (!movedPast(start.x, start.y, touch.clientX, touch.clientY)) return;
      start.moved = true;
      // A finger that rested first is a long press, or a drag of what it pressed.
      if (e.timeStamp - start.at >= LONG_PRESS_MS) {
        start = null;
        return;
      }
    }
    const nb = model.notebook.peek();
    if (!nb || phone.peek() || model.host.singleFile || model.overlay.peek()) return;
    const action = swipeAction({
      dx: touch.clientX - start.x,
      dy: touch.clientY - start.y,
      startX: start.x,
      zone: start.zone,
      shown: model.panelShown(nb),
      tucked: model.tuckedAway.peek(),
      ...start.scroll,
    });
    if (!action) return;
    start = null;
    model.toggleSidebar();
  };
  const end = () => {
    start = null;
  };
  const listeners: [string, (e: Event) => void][] = [
    ['touchstart', down],
    ['touchmove', move],
    ['touchend', end],
    ['touchcancel', end],
  ];
  for (const [type, fn] of listeners) target.addEventListener(type, fn, { capture: true, passive: true });
  return () => {
    for (const [type, fn] of listeners) target.removeEventListener(type, fn, true);
  };
}
