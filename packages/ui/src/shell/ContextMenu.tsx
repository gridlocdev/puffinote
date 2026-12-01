import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { MenuItem } from './shellModel.ts';
import { touchScreen } from './touch.ts';

/** A context menu at a point: arrow keys and Enter, Escape or a click outside to close. */
export function ContextMenu(props: {
  readonly x: number;
  readonly y: number;
  readonly title?: string | undefined;
  readonly items: readonly (MenuItem | null)[];
  readonly onClose: () => void;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const enabled = props.items.map((it, i) => (it && !it.disabled ? i : -1)).filter((i) => i >= 0);
  // On a touch screen the menu opens under a finger, so no item starts out marked as if chosen.
  const [index, setIndex] = useState(touchScreen() ? -1 : (enabled[0] ?? -1));
  const [pos, setPos] = useState({ x: props.x, y: props.y });

  useLayoutEffect(() => {
    ref.current?.focus();
  }, []);
  // Keep the menu on screen. The root's client size is the screen's: on a touch screen a menu hanging off the
  // edge widens the page, and `innerWidth` with it.
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const { clientWidth, clientHeight } = document.documentElement;
    setPos({
      x: Math.max(4, Math.min(props.x, clientWidth - r.width - 4)),
      y: Math.max(4, Math.min(props.y, clientHeight - r.height - 4)),
    });
  }, []);

  const run = (item: MenuItem | null | undefined) => {
    if (!item || item.disabled) return;
    props.onClose();
    queueMicrotask(item.run);
  };
  const step = (d: number) => {
    const at = enabled.indexOf(index);
    const next = at < 0 ? (d > 0 ? 0 : enabled.length - 1) : (at + d + enabled.length) % enabled.length;
    setIndex(enabled[next] ?? -1);
  };

  return (
    <div
      class="pn-backdrop pn-backdrop-clear"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        props.onClose();
      }}
    >
      <ul
        ref={ref}
        class="pn-menu"
        role="menu"
        aria-label={props.title}
        tabIndex={-1}
        style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'ArrowDown') step(1);
          else if (e.key === 'ArrowUp') step(-1);
          else if (e.key === 'Enter' || e.key === ' ') run(props.items[index]);
          else if (e.key === 'Escape' || e.key === 'Tab') props.onClose();
          else return;
          e.preventDefault();
        }}
      >
        {props.title && (
          <li role="presentation" class="pn-menu-title">
            {props.title}
          </li>
        )}
        {props.items.map((item, i) =>
          item === null ? (
            <li key={i} role="separator" class="pn-menu-sep" />
          ) : (
            <li
              key={i}
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.checked}
              class={`${i === index ? 'pn-menu-current' : ''}${item.danger ? ' pn-menu-danger' : ''}${item.checked === undefined ? '' : ' pn-menu-check'}`}
              aria-disabled={item.disabled ? true : undefined}
              title={item.hint}
              onPointerMove={() => !item.disabled && setIndex(i)}
              onClick={() => run(item)}
            >
              <span>{item.label}</span>
              {item.shortcut && <kbd>{item.shortcut}</kbd>}
            </li>
          ),
        )}
      </ul>
    </div>
  );
}
