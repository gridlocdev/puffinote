/**
 * iOS's keyboard trackpad (hold the space bar, or two fingers on the iPad's keyboard) moves the caret over the note,
 * and a second finger selects (PRD §6.5). The note's text isn't in the hidden input WebKit edits, so the iOS app
 * passes each point the trackpad picks to the input as a `keyboardtrackpad` event, and the editor puts the caret
 * there. The editor cancels the event when it takes the point; otherwise WebKit handles it as usual.
 */
export const KEYBOARD_TRACKPAD_EVENT = 'keyboardtrackpad';

export interface KeyboardTrackpadDetail {
  /** `caret` puts the caret at the point; `extend` selects from the selection's anchor to the point. */
  readonly phase: 'caret' | 'extend';
  /** The point, in the page's client coordinates. */
  readonly x: number;
  readonly y: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** The trackpad runs past the note's edges when the finger keeps going, so its point is kept inside the note. */
export function clampToBox(p: Point, box: Box): Point {
  return {
    x: Math.min(Math.max(p.x, box.left + 1), box.right - 1),
    y: Math.min(Math.max(p.y, box.top + 1), box.bottom - 1),
  };
}
