/**
 * The mouse and Tab give the keyboard to every control in WebKit too. There (Safari, and the desktop app on macOS
 * and Linux) a clicked button or checkbox doesn't take the keyboard, which leaves a dialog without Esc, and Tab
 * stops only at text fields unless the system says otherwise. A control with a tab index of its own is left out of
 * both rules, so each gets the index it already has in other browsers. A touch screen keeps the system's way: a
 * button there doesn't take the keyboard, so a tap leaves the on-screen keyboard up.
 */
import { options } from 'preact';
import { TOUCH_QUERY } from './touch.ts';

const CONTROLS: ReadonlySet<unknown> = new Set(['a', 'button', 'input', 'select']);

/** Call once, before the first render. */
export function makeControlsTabStops(): void {
  if (matchMedia(TOUCH_QUERY).matches) return;
  const next = options.vnode;
  options.vnode = (vnode) => {
    if (CONTROLS.has(vnode.type)) {
      const props = vnode.props as { tabIndex?: number };
      props.tabIndex ??= 0;
    }
    next?.(vnode);
  };
}
