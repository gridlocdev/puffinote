import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { cat, html, outline, stats, tokens } from './commands/markdown.ts';
import { info, search, tree } from './commands/notebook.ts';
import { CliError } from './infra/errors.ts';
import { renderHelp, type CommandSpec } from './spec.ts';

export const ROOT_DESCRIPTION = 'Puffinote — Markdown notebook tools for scripts and CI.';

/** The Markdown files the app opens on their own (MARKDOWN_EXTENSIONS in the desktop app). */
const MARKDOWN = /\.(md|markdown|mdown|mkd)$/i;

/**
 * The command tree. `puffinote <path>` with no verb opens the notebook in the app; a Markdown file opens
 * on its own in a window that edits just that file, and any other file opens the folder it is in. Bare
 * `puffinote` prints help.
 */
export function buildRoot(version: string): CommandSpec {
  const root: CommandSpec = {
    name: 'puffinote',
    description: ROOT_DESCRIPTION,
    args: [
      {
        name: 'path',
        description:
          'Notebook folder to open in Puffinote, or a Markdown file to edit on its own (another file opens its folder)',
        arity: 'optional',
      },
    ],
    subcommands: [tree, search, info, html, cat, tokens, stats, outline],
    run(p, con) {
      const target = p.argOrNull('path');
      if (target === null) {
        con.out(renderHelp(root, ['puffinote'], version));
        return 0;
      }
      const full = path.resolve(target);
      if (!existsSync(full)) throw new CliError(`'${target}' does not exist.`);
      if (statSync(full).isDirectory() || MARKDOWN.test(full)) return con.io.launch(full);
      return con.io.launch(path.dirname(full));
    },
  };
  return root;
}
