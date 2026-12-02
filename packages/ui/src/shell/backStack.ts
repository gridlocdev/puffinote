/**
 * Back closes what is open over the note (PRD §6.5): the browser's Back button, Android's Back, and the swipe
 * from the left edge in the iOS app each close the top layer (a dialog, menu or picture, then the sidebar an
 * upright iPad tucked away, or the phone's screen: the note back to its list, the list back to the folders)
 * instead of leaving the app. Each open layer holds one history entry; a layer the app closes itself
 * gives its entry back.
 */
import { effect } from '@preact/signals';
import type { ShellModel } from './shellModel.ts';
import { phone } from './touch.ts';

/** The page's history, as far as the stack uses it. */
export interface BackHistory {
  push(): void;
  back(): void;
}

/**
 * Keeps one history entry per open layer, and closes the top layer when Back takes one. `history.back()` lands
 * later, as a `popstate`: until it does, the stack makes no other history moves (a push now would be the entry
 * that back takes away), and once it lands it catches up with the layers open then.
 */
export class BackStack {
  /** History entries the stack holds. */
  #held = 0;
  /** Layers open now. */
  #wanted = 0;
  /** Entries the app gave back itself, whose `popstate` is still to come. */
  #returning = 0;

  readonly #history: BackHistory;
  /** Close the top layer; it was Back. */
  readonly #closeTop: () => void;

  constructor(history: BackHistory, closeTop: () => void) {
    this.#history = history;
    this.#closeTop = closeTop;
  }

  /** How many layers are open now. */
  layers(count: number): void {
    this.#wanted = count;
    this.#sync();
  }

  /** The history went back one entry. */
  popped(): void {
    if (this.#returning > 0) {
      this.#returning--;
      this.#sync();
      return;
    }
    if (this.#held === 0) return;
    this.#held--;
    this.#closeTop();
  }

  #sync(): void {
    if (this.#returning > 0) return;
    while (this.#held < this.#wanted) {
      this.#history.push();
      this.#held++;
    }
    while (this.#held > this.#wanted) {
      this.#held--;
      this.#returning++;
      this.#history.back();
    }
  }
}

/** A phone screen's depth in the stack: the folders are its root. */
const DEPTH = { folders: 0, notes: 1, note: 2 } as const;

/**
 * How many layers are open: an overlay, a picture, the Format sheet, then the sidebar tucked away on an iPad, or
 * on a phone the screens over the folders.
 */
export function openLayers(model: ShellModel): number {
  const screens =
    model.notebook.value && phone.value && !model.host.singleFile ? DEPTH[model.phoneView.value] : 0;
  const sheet = model.formatSheet.value ? 1 : 0;
  const tucked = model.tuckedAway.value ? 1 : 0;
  return (model.overlay.value ? 1 : 0) + (model.preview.value ? 1 : 0) + sheet + tucked + screens;
}

/**
 * Closes the top layer, Back having taken it: the overlay, then the picture, then the Format sheet, then the iPad's tucked sidebar comes
 * back, or the phone's screen steps back.
 */
export function closeTopLayer(model: ShellModel): void {
  if (model.overlay.peek()) model.close();
  else if (model.preview.peek()) model.closePreview();
  else if (model.formatSheet.peek()) model.closeFormatSheet(false);
  else if (model.tuckedAway.peek()) model.untuckSidebar();
  else model.phoneBack(true);
}

/** Starts Back closing layers on this page. Returns a function that stops. */
export function followBack(model: ShellModel): () => void {
  const stack = new BackStack(
    {
      push: () => history.pushState({ puffinoteLayer: true }, ''),
      back: () => history.back(),
    },
    () => closeTopLayer(model),
  );
  const onPop = () => stack.popped();
  window.addEventListener('popstate', onPop);
  const stop = effect(() => stack.layers(openLayers(model)));
  return () => {
    stop();
    window.removeEventListener('popstate', onPop);
  };
}
