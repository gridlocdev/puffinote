# Puffinote — agent guide

A TypeScript notes app for folders of Markdown files. One UI runs in the browser, in the NAS server's client and in the desktop app (Tauri); a CLI reads notebooks with the same engine. The spec is [docs/plans/prd.md](docs/plans/prd.md), the code layout is [docs/architecture.md](docs/architecture.md), and the commands are in [docs/development.md](docs/development.md). Use the terms in [GLOSSARY.md](GLOSSARY.md) in code, docs and commit messages, and add a term there when a new concept appears.

## Gates

- `just check` (= `pnpm check`) must pass before you commit: Prettier check, ESLint, `tsc -b`, Vitest (including the architecture rules in `test/architecture.test.ts`), the build, and on a Mac the iOS app's Swift compiled with warnings as errors. Fix a Swift warning; don't turn the setting off.
- When the owner corrects something, turn the correction into a rule in `test/architecture.test.ts` or a test, not a comment or a line here.
- Never add to `test/architecture-baseline.json`. Fix the violation; lower or delete its entry when you do. A comment is never permission: a deliberate exception (`ignoreError(promise, 'why')`, an `eslint-disable`, a `@ts-expect-error`) goes in `test/architecture-exceptions.json` only after the owner agrees.
- Timers in the page go through `packages/ui/src/schedule.ts` (`after`, `nextFrame`), never `setTimeout` or `requestAnimationFrame` directly.
- When you change behaviour, add or update a test in the package's `test/` folder, and update the PRD section the code cites (`PRD §n`).
- What only shows in the running app (focus, layout, saving through the server) gets a scenario in `e2e/` under its `docs/features.md` heading, on the fixture notebooks in `e2e/fixtures` only. Run `just e2e` after UI changes, and `just soak` before a release or after a big change to saving or editing.
- Check UI changes headlessly (a browser driven in the background, or the desktop app with `PUFFINOTE_HEADLESS=1`). Never open a visible window to check your work.

## Layout

| Path | What it is |
| --- | --- |
| `packages/text` | Text documents: `TextDocument`, selections, graphemes, decoding, undo history, search, stats. No DOM or Node (ESLint enforces it). |
| `packages/markdown` | The Markdown engine: incremental tokenizers, `MarkdownModel`, editing helpers, the HTML renderer, the outline. No DOM or Node. |
| `packages/node-files` | Notebook files on Node, shared by the server and the CLI (the desktop app has the same rules in Rust, in `files.rs`): atomic saves, per-file locks, listings, moves. |
| `packages/ui` | Preact and signals: the editor, the command catalog, the notebook model, the shell, and the `NotebookStore` adapters. |
| `apps/web` | The Vite entry point. One static build serves the browser, the NAS server and the desktop app. |
| `apps/server` | The NAS server (`node:http`): serves the client and `/api` for the configured roots. No framework. |
| `apps/desktop` | The desktop shell (Tauri): Rust in `src-tauri/`, the bridge script the page gets, the native menu, the folder watcher. |
| `apps/ios` | The iOS app (Capacitor): the web build in a web view, a `puffinoteNative` bridge, and a Swift plugin for folders picked in Files. Never commit an Apple team ID; it goes in the gitignored `apps/ios/ios/signing.local.xcconfig`. |
| `apps/cli` | The `puffinote` CLI: notebook and note commands, run from source. |

## Golden rules

1. **The engine packages stay pure.** `text` and `markdown` know nothing about the DOM, Node, Preact or styling. The engine emits semantic tokens; concealment and styling belong to the editor.
2. **The files are the source of truth.** No database. Editing never rewrites bytes the user didn't touch, and a save writes exactly the buffer.
3. **One command catalog.** The command menu, shortcuts, context menus and the desktop menu bar all read it. Don't wire a key or a menu item past it.
4. **The UI reaches files only through `NotebookStore`.** It never knows whether a notebook is in memory, in the browser, on the NAS or on disk.
5. **Never lose text.** Saves are atomic everywhere. A conflict is shown and the user chooses; nothing merges or overwrites silently.
6. **Security.** The desktop page has no native access but the `puffinoteNative` bridge, and the Rust side lets it into the folders the user granted only. The server confines every path to its root, symlinks included, and checks `Host` when there is no token.
7. **Dependencies.** The runtime dependencies are Preact and `@preact/signals`. Don't add a third-party package without the owner's approval. Pin versions exactly.
8. **Nothing left to interpretation.** If a behaviour isn't in the PRD, stop and ask, then record the answer in the PRD.

## TypeScript conventions

- Strict mode with `noUncheckedIndexedAccess` and `erasableSyntaxOnly`: no enums, parameter properties or namespaces. Use union types and `const` objects.
- Relative imports end in `.ts`. Use `import type` for types only.
- Offsets are UTF-16 code units into the document. Caret motion goes by grapheme cluster.

## Git workflow

- Work on `main`. If a branch is used, rebase it onto `main` and land it with `git merge --ff-only`; don't merge `main` into a branch.
- Keep commits small and coherent.
- Use Conventional Commits with an area scope: `feat(puffinote): …`, `fix(editor): …`, `test(markdown): …`.
- Commit only when `just check` is green and no questions are outstanding.
