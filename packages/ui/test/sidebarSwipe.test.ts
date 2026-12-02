import { describe, expect, it } from 'vitest';
import {
  EDGE_PX,
  SWIPE_PX,
  swipeAction,
  TRACKPAD_PX,
  trackpadAction,
  type SwipeInput,
  type TrackpadGesture,
} from '../src/shell/sidebarSwipe.ts';

const swipe = (s: Partial<SwipeInput>): SwipeInput => ({
  dx: 0,
  dy: 0,
  startX: 300,
  zone: 'sidebar',
  shown: true,
  tucked: false,
  ...s,
});

describe('a swipe on an iPad (PRD §6.5)', () => {
  it('hides the sidebar when it goes left across the sidebar or the rail', () => {
    expect(swipeAction(swipe({ dx: -SWIPE_PX }))).toBe('hide');
    expect(swipeAction(swipe({ dx: -SWIPE_PX, zone: 'rail' }))).toBe('hide');
    expect(swipeAction(swipe({ dx: -SWIPE_PX, zone: 'note' }))).toBe('hide');
    expect(swipeAction(swipe({ dx: -SWIPE_PX, zone: 'other' }))).toBeNull();
    expect(swipeAction(swipe({ dx: -SWIPE_PX, shown: false }))).toBeNull();
  });

  it('is not a swipe until it has gone far enough, and mostly sideways', () => {
    expect(swipeAction(swipe({ dx: -(SWIPE_PX - 1) }))).toBeNull();
    expect(swipeAction(swipe({ dx: -60, dy: 31 }))).toBeNull();
    expect(swipeAction(swipe({ dx: -60, dy: 30 }))).toBe('hide');
  });

  it('brings it back going right from the left edge or across the rail', () => {
    const hidden = { dx: SWIPE_PX, shown: false, zone: 'other' as const };
    expect(swipeAction(swipe({ ...hidden, startX: EDGE_PX }))).toBe('show');
    expect(swipeAction(swipe({ ...hidden, startX: EDGE_PX + 1 }))).toBeNull();
    expect(swipeAction(swipe({ ...hidden, startX: 40, zone: 'rail' }))).toBe('show');
    expect(swipeAction(swipe({ ...hidden, startX: 400, zone: 'note' }))).toBe('show');
    expect(swipeAction(swipe({ dx: SWIPE_PX, startX: 0 }))).toBeNull();
  });

  it('leaves the swipe to something under the finger that can still scroll that way', () => {
    expect(swipeAction(swipe({ dx: -SWIPE_PX, zone: 'note', scrollsRight: true }))).toBeNull();
    expect(swipeAction(swipe({ dx: -SWIPE_PX, zone: 'note', scrollsLeft: true }))).toBe('hide');
    const hidden = { dx: SWIPE_PX, shown: false, zone: 'note' as const };
    expect(swipeAction(swipe({ ...hidden, scrollsLeft: true }))).toBeNull();
    expect(swipeAction(swipe({ ...hidden, scrollsRight: true }))).toBe('show');
  });

  it('leaves the left edge to Back while a picked note has the sidebar tucked away', () => {
    const tucked = { dx: SWIPE_PX, shown: false, tucked: true, zone: 'other' as const };
    expect(swipeAction(swipe({ ...tucked, startX: 0 }))).toBeNull();
    expect(swipeAction(swipe({ ...tucked, startX: 0, zone: 'note' }))).toBeNull();
    expect(swipeAction(swipe({ ...tucked, startX: 400, zone: 'note' }))).toBe('show');
    expect(swipeAction(swipe({ ...tucked, startX: 40, zone: 'rail' }))).toBe('show');
  });
});

const pad = (g: Partial<TrackpadGesture>): TrackpadGesture => ({
  deltaX: 0,
  deltaY: 0,
  zone: 'note',
  scrollsLeft: false,
  scrollsRight: false,
  ...g,
});

describe('two fingers on a trackpad (PRD §6.5)', () => {
  it('hide the sidebar moving left, and bring it back moving right over the note or the rail', () => {
    expect(trackpadAction(pad({ deltaX: TRACKPAD_PX }), true)).toBe('hide');
    expect(trackpadAction(pad({ deltaX: TRACKPAD_PX, zone: 'sidebar' }), true)).toBe('hide');
    expect(trackpadAction(pad({ deltaX: -TRACKPAD_PX }), false)).toBe('show');
    expect(trackpadAction(pad({ deltaX: -TRACKPAD_PX, zone: 'rail' }), false)).toBe('show');
    expect(trackpadAction(pad({ deltaX: -TRACKPAD_PX, zone: 'sidebar' }), true)).toBeNull();
  });

  it('wait for a long enough, mostly sideways travel', () => {
    expect(trackpadAction(pad({ deltaX: TRACKPAD_PX - 5 }), true)).toBeNull();
    expect(trackpadAction(pad({ deltaX: TRACKPAD_PX * 2, deltaY: TRACKPAD_PX * 1.5 }), true)).toBeNull();
  });

  it('scroll a long line instead, while it can still go that way', () => {
    expect(trackpadAction(pad({ deltaX: TRACKPAD_PX, scrollsRight: true }), true)).toBeNull();
    expect(trackpadAction(pad({ deltaX: -TRACKPAD_PX, scrollsLeft: true }), false)).toBeNull();
  });
});
