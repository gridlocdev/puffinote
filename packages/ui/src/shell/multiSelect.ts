import { isMac } from '../commands/shortcut.ts';

/**
 * A click that adds an item to a multi-selection or takes it out (the file tree and the tab strip, PRD §6.1,
 * §7): ⌘-click or Ctrl+click. On the Mac a Ctrl+click arrives as a right-click instead (`isCtrlClickMenu`), so
 * there only ⌘ counts here and the item isn't toggled twice.
 */
export function togglesItem(e: MouseEvent): boolean {
  return isMac ? e.metaKey : e.ctrlKey || e.metaKey;
}

/**
 * macOS turns a Ctrl+click into a right-click: a `contextmenu` event with the main button. That one toggles the
 * item like ⌘-click instead of opening the menu; a real right-click (or two-finger click) still opens it.
 */
export function isCtrlClickMenu(e: MouseEvent): boolean {
  return isMac && e.ctrlKey && e.button === 0;
}
