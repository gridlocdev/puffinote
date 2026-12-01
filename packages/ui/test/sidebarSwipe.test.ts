import { describe, expect, it } from 'vitest';
import { EDGE_PX, SWIPE_PX, swipeAction, type SwipeInput } from '../src/shell/sidebarSwipe.ts';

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
