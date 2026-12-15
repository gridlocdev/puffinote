# Puffinote glossary

The words Puffinote's code, docs and interface use for its own ideas. Use these terms in code, docs and commit messages, and add one here when a new concept appears.

## Language

### Files

**Notebook**: The one folder Puffinote has open, with everything in it. One notebook per window. _Avoid_: vault, workspace, library (the library is a layout)

**Note**: A Markdown file in the notebook (`.md`). It is the file itself; Puffinote keeps no copy of it anywhere else. _Avoid_: document, page, entry

**Picture**: An image file in the notebook, shown in a note by a `![alt](path)` link or a wiki embed, and opened in a tab of its own. _Avoid_: image, attachment (the picture folder's default name is `attachments`, but the thing is a picture)

**Picture folder**: The folder pasted and dropped pictures are saved in, set by the Picture folder setting (`attachments` by default), or a folder beside each note.

**Notebook state**: The `.puffinote/` folder inside the notebook: its settings, session, search index and, in the browser and on the NAS, its Trash. _Avoid_: config, metadata

### Hosts

**Host**: Where Puffinote runs and how it reaches the notebook's files: desktop, browser, NAS or iOS. One build serves all four. _Avoid_: platform, target

**Desktop**: The desktop app, built with Tauri. It opens any folder on disk.

**Browser notebook**: The notebook the browser keeps in its origin-private storage. A browser never opens a folder from disk. _Avoid_: web notebook, local notebook

**iOS app**: Puffinote on iPhone and iPad: the web build in a Capacitor web view. It opens folders picked in the Files picker. _Avoid_: mobile app

**NAS**: The self-hosted server and the page it serves, on the folders named in `PUFFINOTE_ROOTS`. _Avoid_: server mode, self-hosted

**Store**: The adapter (`NotebookStore`) through which the UI reaches the notebook's files on every host. _Avoid_: backend, file system

### Layouts and panels

**Layout**: How the window is arranged, from the Layout setting: the icon rail or the library.

**Icon rail**: The default layout: a narrow rail of buttons on the left, a floating panel beside it, and notes in tabs. _Avoid_: sidebar layout, activity bar

**Rail**: The column of buttons in the icon rail layout: the notebook button, one button per panel, Hide Sidebar and Settings.

**Panel**: The floating card the rail opens: Files, Filter, Search, Outline or Recent. One shows at a time. _Avoid_: pane, sidebar view

**Library**: The other layout: the notebook's folders beside a note list, with one note open at a time and no tabs. _Avoid_: notebook (the notebook is the folder)

**Note list**: The middle column of the library layout: a card per file in the current scope, with a Sort menu.

**Scope**: What the note list shows: All notes, Pinned, Recent or one folder.

**Path bar**: The bar above the note in the library layout: the folders leading to it, its name, and the Outline and History buttons. _Avoid_: breadcrumbs

**Phone screens**: On a phone, the library layout's columns one at a time: Folders, Notes and Note, with **‹** and Back going back one. _Avoid_: drawer, page, sheet (a sheet is a menu or dialog from the bottom)

**Format sheet**: The panel of formatting buttons that **Aa** shows in the on-screen keyboard's place on a touch screen. _Avoid_: format menu, toolbar

**Keyboard bar**: The row of buttons over the on-screen keyboard while a note is being typed on a touch screen: Aa, Checklist, Table, Picture, and ✓ to put the keyboard away. _Avoid_: accessory bar, toolbar

**Note Actions**: The **⋯** button at the end of the tab strip on a phone, and its menu of the note's actions. _Avoid_: more menu, overflow menu

**Tree**: The Files panel's list of folders and files. _Avoid_: explorer, file browser

### Tabs and editing

**Tab**: One open file in the icon rail layout. Each open file has one tab.

**Active tab**: The tab whose file shows in the editor. Not the same as the selected row in the tree.

**Dirty**: A tab with edits not yet saved. It shows a dot. _Avoid_: modified, unsaved tab

**Pinned tab**: A tab kept at the start of the tab strip, which Close Others and Close All leave open.

**Pinned note**: A note listed under Pinned in the library. Pinning a note and pinning a tab are separate.

**View**: How the editor draws a note: Rich view, Formatted view or Raw text, switched from the status bar (on a phone, from Note Actions). _Avoid_: mode, preview

**Rich view**: The default view: full rich text, where formatting shows and the Markdown markers never do. `live` in code. _Avoid_: live preview, WYSIWYG

**Formatted view**: The same formatting with every marker shown. `source` in code. _Avoid_: source view, markdown view

**Raw text**: The literal source in one monospace style. `raw` in code. _Avoid_: plain text, source

**Reveal**: Showing Markdown that Rich view hides: a code fence line while the caret is on it, or a picture's `![](…)` after View Link Text. _Avoid_: expand, unconceal

**Task**: A list item with a checkbox. It has three states: Not started (`[ ]`), In progress (`[/]`) and Done (`[x]`). _Avoid_: todo, checklist item

### Commands

**Command**: One action in the command catalog, with a title, a group (its menu) and maybe a shortcut. _Avoid_: action

**Command catalog**: The one list of commands that the command menu, shortcuts, context menus and the desktop menu bar all read. _Avoid_: registry, keymap

**Command menu**: The searchable list of every command, opened with ⌘K. _Avoid_: command palette, palette

**Quick Open**: The dialog that opens any file in the notebook by name, opened with ⌘O. _Avoid_: Go to File, fuzzy finder

**Keyboard Shortcuts**: The dialog that lists every command with a shortcut, by menu. **Press a Key** in it shows which command a chord runs, without running it. _Avoid_: cheat sheet, keymap

### Saving and safety

**Auto-save**: Saving a note a second after the last edit, from the Save automatically setting.

**Revert to Saved**: Throwing away a tab's edits and taking the file as it is on disk. _Avoid_: discard changes, reload

**Recovery copy**: The copy of a dirty tab's text that Puffinote keeps outside the notebook, so a crash doesn't lose it. Offered back in a banner with Restore and Discard. _Avoid_: backup, autosave file

**Conflict**: A note changed on disk while its tab had edits. The user chooses Keep My Version or Reload from Disk; nothing merges. _Avoid_: merge conflict, external change (that is any change on disk, conflict or not)

**Trash**: Where Delete…, Delete Picture and Find Unused Pictures move things. On the desktop it is the system Trash; in the browser and on the NAS it is **the notebook's Trash**, in `.puffinote/trash/`, with Show Trash… and Restore. _Avoid_: bin, recycle bin, deleted items

### Settings

**Preferences**: The settings scope that applies to every notebook. _Avoid_: global settings, user settings

**This notebook**: The settings scope that overrides Preferences for one notebook, kept in `.puffinote/settings.json`. _Avoid_: workspace settings, local settings

## Relationships

- A **notebook** holds **notes**, **pictures** and other files, plus its **notebook state**.
- Each **host** reaches the notebook only through a **store**.
- The **icon rail** layout has a **rail**, **panels** and **tabs**; the **library** layout has the library, a **note list** with a **scope**, and a **path bar**.
- Every **command** is in the **command catalog**; the **command menu**, **Keyboard Shortcuts**, context menus and the desktop menu bar show it.
- A **dirty** tab has a **recovery copy**, and may meet a **conflict**.

## Flagged ambiguities

- "Pinned" names two things: a **pinned tab** (icon rail) and a **pinned note** (library). Say which.
- "Library" is a layout, not the notebook.
- "Trash" is the system Trash on the desktop and **the notebook's Trash** elsewhere. Messages say which.
- "Selected" is the row with the highlight in the tree or note list; "active" is the tab or note open in the editor.
