import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Notebook } from '../notebook/notebook.ts';
import type { Tab } from '../notebook/tab.ts';
import { Icon } from './Icon.tsx';
import { isCtrlClickMenu, togglesItem } from './multiSelect.ts';
import type { ShellModel } from './shellModel.ts';

/** How far the pointer moves before a press on a tab becomes a drag. */
const DRAG_START_PX = 5;

interface TabDrag {
  readonly tabs: readonly Tab[];
  readonly x: number;
  readonly y: number;
  /** The tab they would go before; null for the end of the strip. */
  readonly before: Tab | null;
}

/**
 * The open documents (PRD §7): click to show, middle-click or × to close, right-click for pinning and the
 * closing verbs, ⌘-click or Ctrl+click to select several, drag to reorder. Pinned tabs sit in their own group
 * at the start, outside the part that scrolls.
 */
export function TabStrip({ model, nb }: { readonly model: ShellModel; readonly nb: Notebook }) {
  const tabs = nb.tabs.value;
  const active = nb.active.value;
  const ref = useRef<HTMLDivElement>(null);
  const showExt = nb.config.settings.value.showFileExtensions;
  const strip = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<TabDrag | null>(null);
  const selected = new Set(nb.selectedTabs());
  const several = selected.size > 1;
  const dragged = new Set(drag?.tabs);

  // The shortest scroll that brings the active tab into view; a tab already on screen doesn't move. It runs
  // whenever the active tab or the tabs' order changes, so a tab just opened, reopened in its old place
  // (⇧⌘T) or unpinned is shown.
  useLayoutEffect(() => {
    ref.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, tabs, active?.pinned.value]);

  const menu = (tab: Tab, e: MouseEvent) => {
    e.preventDefault();
    // macOS makes Ctrl+click a right-click; on a tab it selects, as ⌘-click does.
    if (isCtrlClickMenu(e)) nb.toggleTabSelected(tab);
    else model.openTabMenu(tab, { x: e.clientX, y: e.clientY });
  };

  const show = (tab: Tab) => {
    nb.activate(tab);
    if (tab.state) model.focusEditor();
  };

  /** The tab the dragged ones would land before at `x`, skipping those being dragged; null for the end. */
  const dropBefore = (x: number, moving: ReadonlySet<Tab>): Tab | null => {
    const byId = new Map(nb.tabs.peek().map((t) => [String(t.id), t]));
    let found = false;
    for (const el of strip.current?.querySelectorAll<HTMLElement>('[data-tab-id]') ?? []) {
      const tab = byId.get(el.dataset.tabId ?? '');
      if (!tab) continue;
      if (!found) {
        const r = el.getBoundingClientRect();
        found = x < r.left + r.width / 2;
      }
      if (found && !moving.has(tab)) return tab;
    }
    return null;
  };

  const onPointerDown = (e: PointerEvent, tab: Tab) => {
    if (e.button !== 0 || isCtrlClickMenu(e)) return;
    if (togglesItem(e)) {
      e.preventDefault();
      nb.toggleTabSelected(tab);
      return;
    }
    // A press on one of several selected tabs waits for the release to show it, so a drag takes them all.
    const group = several && selected.has(tab) ? nb.selectedTabs() : [tab];
    const moving = new Set(group);
    if (group.length === 1) show(tab);
    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDrag(null);
    };
    const onMove = (ev: PointerEvent) => {
      if (!started) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_START_PX) return;
        started = true;
      }
      setDrag({ tabs: group, x: ev.clientX, y: ev.clientY, before: dropBefore(ev.clientX, moving) });
    };
    const onUp = (ev: PointerEvent) => {
      stop();
      if (started) nb.moveTabs(group, dropBefore(ev.clientX, moving));
      else if (group.length > 1) show(tab);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const lastTab = tabs.at(-1);

  const render = (tab: Tab) => {
    const pinned = tab.pinned.value;
    const name = showExt ? tab.name : tab.name.replace(/\.[^.]+$/, '') || tab.name;
    const dirty = tab.dirty.value;
    const conflict = tab.conflict.value !== 'none';
    return (
      <div
        key={tab.path.value}
        role="tab"
        class={`pn-tab${conflict ? ' pn-tab-conflict' : ''}${pinned ? ' pn-tab-pinned' : ''}${several && selected.has(tab) ? ' pn-tab-multi' : ''}${dragged.has(tab) ? ' pn-tab-dragged' : ''}${drag && drag.before === tab ? ' pn-tab-drop-before' : ''}${drag && drag.before === null && tab === lastTab ? ' pn-tab-drop-after' : ''}`}
        aria-selected={tab === active}
        data-tab-id={tab.id}
        data-selected={several && selected.has(tab) ? 'true' : undefined}
        title={tab.path.value}
        onPointerDown={(e) => onPointerDown(e, tab)}
        onAuxClick={(e) => {
          if (e.button === 1) model.closeTab(tab).catch(model.report);
        }}
        onContextMenu={(e) => menu(tab, e)}
      >
        <span class="pn-tab-name">{name}</span>
        {pinned ? (
          <button
            class={`pn-tab-close pn-tab-pin${dirty ? ' pn-tab-dirty' : ''}`}
            tabIndex={-1}
            aria-label={dirty ? `Unpin ${name} (unsaved)` : `Unpin ${name}`}
            title="Unpin"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => nb.setTabPinned(tab, false)}
          >
            <span class="pn-dot" />
            <Icon name="pin" />
          </button>
        ) : (
          <button
            class={`pn-tab-close${dirty ? ' pn-tab-dirty' : ''}`}
            tabIndex={-1}
            aria-label={dirty ? `Close ${name} (unsaved)` : `Close ${name}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              model.closeTab(tab).catch(model.report);
            }}
          >
            <span class="pn-dot" />
            <Icon name="x" />
          </button>
        )}
      </div>
    );
  };
  const pinned = tabs.filter((t) => t.pinned.value);
  return (
    <div class="pn-tabs" role="tablist" aria-label="Open notes" aria-multiselectable="true" ref={strip}>
      {pinned.length > 0 && (
        <div class="pn-tabs-pinned" role="presentation">
          {pinned.map(render)}
        </div>
      )}
      <div class="pn-tabs-scroll" role="presentation" ref={ref}>
        {tabs.filter((t) => !t.pinned.value).map(render)}
      </div>
      {drag && (
        <div class="pn-drag-ghost" style={{ transform: `translate(${drag.x + 12}px, ${drag.y + 8}px)` }}>
          {drag.tabs.length === 1 ? drag.tabs[0]!.name : `${drag.tabs.length} tabs`}
        </div>
      )}
    </div>
  );
}
