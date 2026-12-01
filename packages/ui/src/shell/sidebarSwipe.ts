/**
 * Swipes for the sidebar on an iPad (PRD §6.5): a finger swiped left across the sidebar (or the rail, or the
 * Library's folders and note list) hides it, and one swiped right from the screen's left edge, or across the
 * rail, brings it back. A sidebar tucked away for a note holds a Back entry, so the edge there is Back's: the
 * iOS app's edge swipe and Safari's take it, and this leaves it to them. A phone has its own screens and Back.
 */
import type { ShellModel } from './shellModel.ts';
import { LONG_PRESS_MS, movedPast, phone } from './touch.ts';

/** How far a finger travels sideways before it is a swipe. */
export const SWIPE_PX = 50;
/** How close to the screen's left edge a swipe starts to bring the sidebar back. */
export const EDGE_PX = 24;

/** Where a finger came down: on the sidebar, on the rail, or anywhere else. */
export type SwipeZone = 'sidebar' | 'rail' | 'other';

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
}

/** What a finger's travel so far does to the sidebar, if anything. */
export function swipeAction(s: SwipeInput): 'hide' | 'show' | null {
  // Mostly sideways and far enough: a scroll down the tree that drifts is not a swipe.
  if (Math.abs(s.dx) < SWIPE_PX || Math.abs(s.dx) < 2 * Math.abs(s.dy)) return null;
  if (s.dx < 0) return s.shown && s.zone !== 'other' ? 'hide' : null;
  if (s.shown) return null;
  return s.zone === 'rail' || (s.startX <= EDGE_PX && !s.tucked) ? 'show' : null;
}

/** What a finger landing on `el` would drag or type in instead of swiping. */
const NOT_A_SWIPE = 'input, textarea, select, [contenteditable="true"], .pn-resizer';

function zoneOf(el: Element): SwipeZone {
  if (el.closest('.pn-sidebar, .pn-library, .pn-notes')) return 'sidebar';
  return el.closest('.pn-rail') ? 'rail' : 'other';
}

/** Starts the sidebar's swipes on this page. Returns a function that stops. */
export function followSidebarSwipe(model: ShellModel, target: EventTarget = document): () => void {
  let start: { x: number; y: number; at: number; zone: SwipeZone; moved: boolean } | null = null;

  const down = (e: Event) => {
    const t = e as TouchEvent;
    start = null;
    if (t.touches.length !== 1 || !(t.target instanceof Element) || t.target.closest(NOT_A_SWIPE)) return;
    const touch = t.touches[0]!;
    start = { x: touch.clientX, y: touch.clientY, at: e.timeStamp, zone: zoneOf(t.target), moved: false };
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
