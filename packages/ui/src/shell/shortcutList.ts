import type { Command, CommandCatalog, CommandGroup } from '../commands/command.ts';
import { listsShortcut } from '../commands/keyLookup.ts';

/** The order Keyboard Shortcuts lists the groups in: the menu bar's. */
const GROUP_ORDER: readonly CommandGroup[] = ['File', 'Edit', 'Insert', 'Format', 'View', 'Go', 'Help'];

/** The listed commands whose title, description, group or keys hold `query`, grouped in menu order. */
export function shortcutGroups(
  catalog: CommandCatalog,
  query: string,
): { readonly group: CommandGroup; readonly commands: readonly Command[] }[] {
  const q = query.trim().toLowerCase();
  const shown = catalog.all.filter(
    (c) =>
      listsShortcut(catalog, c) &&
      (!q || `${c.title} ${c.description} ${c.group} ${c.shortcutText}`.toLowerCase().includes(q)),
  );
  return GROUP_ORDER.map((group) => ({ group, commands: shown.filter((c) => c.group === group) })).filter(
    (g) => g.commands.length > 0,
  );
}
