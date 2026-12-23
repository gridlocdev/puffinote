# Changelog

## 2.0.0

### Before you update

- **The Mac app now needs macOS 15.4 or later.** Version 1.1.0 ran on macOS 13 and later. If your Mac has an older macOS, stay on [1.1.0](https://github.com/gridlocdev/puffinote/releases/tag/v1.1.0), and choose **Skip This Version** when it tells you about 2.0.0.
- **On Windows, uninstall the old version before you install this one.** The new installer doesn't replace it, so you would end up with two copies of Puffinote. Uninstalling the old one keeps your settings and files.
- **Windows and Linux use the system's web view.** On Windows that is WebView2, which Windows 11 has and the installer downloads if it's missing. On Linux it is WebKitGTK 4.1, and the AppImage needs a system at least as new as Ubuntu 22.04.
- **On Windows and Linux, Export as PDF… opens the print dialog.** Choose **Save as PDF** or **Print to File** there. On a Mac it still writes the file directly.
- **If you build the desktop app yourself, you now need Rust** and [what Tauri needs on your system](https://github.com/gridlocdev/puffinote/blob/v2.0.0/docs/development.md#getting-set-up).

### What's new

- **Puffinote for iPhone and iPad.** Open any folder from the Files picker, on your iPhone, in iCloud Drive or another provider, and Puffinote keeps it in Recent Notebooks. As on the desktop, it warns you before saving over a note that changed somewhere else. You build the app from source with Xcode on a Mac, and `just install-ios` puts it on every iPhone and iPad paired with that Mac ([how to build it](https://github.com/gridlocdev/puffinote/blob/v2.0.0/docs/development.md#the-ios-app)). It has no **Export as PDF…**.
- **A new layout for phones**, in the browser and in the iPhone app. Puffinote works like Notes on iPhone: Folders, then a folder's notes, then the note, one screen at a time, with **‹** and the edge swipe going back. The note list's filter box finds notes by name or text, and the keyboard stays down until you tap in the note. Buttons are bigger, and the status bar shows only notices.
- **Note actions with a finger.** The **⋯** button at the top of a note holds Find in Note, the view, Rename, Move and Delete, and **Outline** lists its headings. Hold a finger on a note, folder or picture for its menu. Back closes menus and dialogs.
- **Formatting on a touch screen.** A bar over the keyboard adds a checklist, a table or a picture from your photos or camera, and **✓** puts the keyboard away. **Aa** swaps the keyboard for the Format sheet: Title, Heading, Subheading and Body, bold, italic, strikethrough, highlight, lists, indents and quotes. On an iPad mini on its side, where the keyboard leaves little room, the bar becomes one scrolling row of every format button.
- **Move the caret with the space bar.** In the iPhone and iPad app, hold the space bar and slide to move the caret through the note.
- **A layout for iPads.** Upright, a note you pick takes the whole width and the sidebar tucks away until you swipe in from the left edge or tap the sidebar button. On its side, the sidebar and the note sit side by side. Swipe left across the sidebar or the note to hide the sidebar, and right across the note to bring it back. A **⋯** button opens the command menu without a keyboard.
- **A smaller desktop app.** It now uses the web view that comes with your system instead of a browser of its own, so it takes a fraction of the space and less memory. Your recent notebooks, settings and unsaved text carry over the first time you open it.
- **Close Notebook** in the notebook menu and the command menu goes back to the welcome screen, and Puffinote starts there next time until you open a notebook.
- **Swipe the sidebar away on a Mac.** Swipe two fingers left on the trackpad to hide the sidebar, and right to bring it back.
- **Insert Table, Insert Picture…, Indent and Outdent** are in the command menu everywhere.

### Improvements

- **Rich view is full rich text.** The Markdown markers, `#`, link addresses, table pipes and code fences no longer show when the caret reaches the text they format, and Backspace and Delete act on the text you see. **Formatted** view still shows them all. A code block's fence shows only while the caret is on its line, so you can change the language.
- **Edit tables in place.** In Rich view a table is a grid of cells you type in.
- **Links have a menu.** In Rich view, clicking or tapping a link offers **Open Link**, **Edit Link…** and **Remove Link**, and **Insert Link** asks for the text and the address.
- **Larger text on phones and tablets.** Notes use bigger text with narrower margins, and lists, headers and menus are bigger too.
- **Copied pictures reach more apps.** Copying text with pictures also puts a picture on the clipboard by itself, for apps that don't take formatted text. In Safari and on iPhone and iPad, every picture in the selection goes along this way. A browser that takes only one, such as Chrome, gets the first.

### Bugs fixed

- **Next Tab** and **Previous Tab** put the keyboard in the note they show, so you can type straight away.
- Videos in a note play in the desktop app.
- When the system hadn't yet let the desktop app look at a recent notebook's folder, the app no longer takes the notebook for deleted and opens an older one instead.
- In Safari, a button you click in a dialog takes the keyboard, so Esc still closes the dialog, and Tab reaches every button and checkbox.
- In Safari, Backspace with nothing to delete no longer goes back a page and out of the app.
- In Safari, typing and finding in a very long note no longer takes seconds a key.
- In Safari, copying text with pictures puts the pictures on the clipboard, instead of saying it couldn't.
- In Safari, the system no longer corrects words as you type them in a note.
- In Safari on an iPhone, typing fast no longer drops letters.

## 1.1.0

### Before you update

- **Next Task Status is now `⇧⌘L`.** It was `⌥⌘L`. `⇧⌘L` used to be **Remove Checkbox**, which no longer has a shortcut. To take off a checkbox and keep the bullet, press `⌘.` on the task, which used to leave a bare `[ ]` behind.
- **On macOS, `Ctrl`-click in the file tree and the tab bar now selects** instead of opening the menu. For the menu, right-click or click with two fingers.

### What's new

- **Undo changes to files.** With the file tree or the note list in front, `⌘Z` and `⇧⌘Z` undo and redo renames, moves, merges, new notes and folders, deletes, imports and restores from the Trash. After a delete, the status bar offers **Undo** too. The desktop app keeps a copy of what you delete until the window closes, and says first when a delete is too big for that.
- **Open a Markdown file on its own.** The desktop app can be your default app for `.md` files. A file opened from Finder, Explorer or the Dock gets a window of its own with no sidebar or tabs, and nothing is written beside the file. `puffinote Note.md` now opens the note this way instead of its folder.
- **Select several files at once.** Shift-click, `⇧↑` and `⇧↓`, or `⌘`-click and `Ctrl`-click select rows in the file tree, and you can then delete, move or open them together.
- **Rearrange your tabs.** Drag a tab to move it. `⌘`-click or `Ctrl`-click selects several, and `⌘W`, **Pin Tab** and a drag act on all of them.
- **Reopen a closed tab** with **Reopen Closed Tab** (`⇧⌘T`). It comes back at its old place with its pin, view and caret, even if the note was moved or renamed since.
- **Play videos in a note.** Linked or embedded `.mp4`, `.webm` and `.mov` files play in place with their own controls, in the desktop app and on a NAS.
- **Merge folders.** When **Move To…** meets a folder of the same name, **Merge** moves everything across without overwriting anything. **Move To…** now lists every folder, and if the name is taken there it offers **Rename…** with a free name.
- **Look up any shortcut.** **Keyboard Shortcuts** (Help menu, `⇧⌘/`) lists them all by menu, with a search box. **Press a Key…** shows which command a shortcut runs without running it.
- **Copy a code block** with the **Copy** button at its top right.
- **Find a note in the file tree** with **Show in Sidebar**, in the right-click menu of a tab or a search result.
- **Delete the note in front** with **Delete Note…** in the command menu.

### Improvements

- **Pictures act as one character.** A picture is selected, highlighted and deleted whole, and Shift+↑ and Shift+↓ step past tall ones. Copying just a picture also copies the image itself, for apps that take one. The caret after a picture sits at its bottom right.
- **Next Task Status changes every task you selected**, not only the one at the caret.
- **Numbered lists take in their neighbours.** A numbered item you type or make with `⌘/` right above or below a list joins it, and the list renumbers.
- **Rename… keeps the extension outside the field**, so you only edit the name.
- **`⌘↵` presses a dialog's default button** (`Ctrl+Enter` on Windows and Linux) from any field in it. It never answers a question that deletes something.
- **Keyboard focus is easier to follow.** It's always drawn as a ring in the accent colour. The Outline and Recent panels are one Tab stop each, and the arrow keys, Home and End move within them.
- **Reduced motion is respected.** With the system setting on, nothing animates and the caret stops blinking.
- **Dropdowns, checkboxes, search fields and scrollbars match the app**, in light and dark.
- **Search results read like the note**, without Markdown markers such as `**`, `- [ ]` and link targets.
- **Deleting a row in the file tree selects the row below it**, or the one above at the bottom, instead of nothing.
- **The desktop app is harder to tamper with.** It runs only its own unaltered code, and other programs can't start it as a plain Node runtime or with a debugger attached.
- **Small touches:** straight lines between cards in the Library's note list, one letter on the rail's notebook button for a one-word name, and the Window menu before Help in the menu bar.
- If you build Puffinote yourself, `just install-cli` puts the `puffinote` command on your PATH, and `just install-desktop` asks before quitting a running Puffinote, then installs the new version and opens it again.

### Bugs fixed

- macOS dictation and other input methods write into the note as you speak or type, instead of in a small box that scrolled out of sight.
- Inside a code block, Backspace and Delete take one character at a time, and joining lines no longer renumbers lines that look like a numbered list.
- The selection shows over code blocks, inline code and highlights.
- Clicking a folder to open or close it keeps the keyboard in the file tree, so the arrow keys go on from it.
- An open dialog keeps the keyboard. Choosing **Filter** and then **Delete…** quickly could leave you typing in the Filter box behind the question.
- **Show Trash…** opens the Trash even when it's empty, and says so.
- In the browser and on a NAS, the bottom of the app, with the Settings button and the view switcher, is no longer cut off.
- On a phone, the Files panel moves out of the way when a note opens. A rail button brings it back.
- The desktop welcome screen fills the window, without grey strips on the right and bottom.

## 1.0.0

Puffinote 1.0.0 is the first stable release.

### Bugs fixed

- Giving a second new note or folder the same name before the first one appears, or renaming something to that name, now says the name already exists instead of showing a save error. The same goes for the name of an item you're restoring from the Trash at that moment.
- Renaming or moving something you just deleted no longer fails with an error: Puffinote says it's gone. A delete asked for right after a rename deletes the renamed item.
- A note deleted just before you closed the page is no longer looked for when the notebook opens again.

## 0.2.4

### What's new

- **Copy notes into other apps with their formatting and pictures.** A copied selection pastes into Word, OneNote, Mail or Google Docs with its bold, lists and headings, and its pictures go along as pictures, not links. A picture inside the selection is tinted, so you can see it will be copied. Puffinote and plain-text apps still get the Markdown.
- **See pictures embedded as `![[name.png]]`**, the way other Markdown apps paste them. Puffinote finds them by name wherever they are in the notebook, and **Export as HTML…** and **Export as PDF…** include them. `![[name.png|300]]` draws one 300 px wide.
- **Switch notebooks from the rail.** Click the notebook's initials at the top of the rail for **Recent Notebooks**, to show the notebook's folder in Finder or Explorer, or to open another one. Notebooks whose folder you deleted drop off the list when Puffinote starts. Ones on an unplugged drive or a server that's off stay.

### Improvements

- **Search is faster and matches words in any order.** "budget march" finds "the March budget", and accents don't matter. Put a phrase in quotes to find it as typed. Words match from their start, so "budget" no longer finds "unbudgeted". The best matches come first. Puffinote keeps an index, so a search reads only the notes that changed since the last one. The Library's **Filter** box uses it too.
- **Bullets look like OneNote's.** Each nesting level has its own shape, from disc, circle and square down to small diamonds, all drawn at one size.
- **Tab and Shift+Tab move the highlight** in the command menu, Go to File and Move To, as `↓` and `↑` do.
- **Shift+Tab on a top-level list item turns it into a plain line**, taking off its bullet, number or checkbox.
- **The NAS server reads its port from `PUFFINOTE_PORT`**, like its other settings. `PORT` still works when that is unset, so existing Docker setups keep running.

### Bugs fixed

- When a note changes outside Puffinote, the caret no longer lands inside an emoji, where the next keystroke garbled it.
- If another app saves an open note in a different text encoding, your next save keeps that encoding.
- **Reload from Disk** no longer puts back an older version when a save finishes while it reads.
- Pasting or dropping a picture with the caret at the very end of a note links it. Before, the file was saved but no link went into the note.
- The desktop app opens a folder it's launched with (from Finder, the Dock or the command line) instead of reopening the last notebook.
- On a slow NAS, renaming or moving a folder while a new note in it is still being written works, and so does renaming a note again before the first rename finishes.
- If the NAS stops answering, a save, read or move fails after 20 seconds and says so. Before, it could wait forever.
- A dialog you open while a new note or folder is still being made keeps the keyboard. Before, your typing could go into the note or the file tree behind it.
- `⌘Z` in a dialog's empty text box no longer undoes typing in the note behind it.

## 0.2.3

### Improvements

- **Headings inside quotes look like headings.** A line such as `> ## Note` is drawn at heading size in the editor, and the export drops its closing `#` marks as it does for other headings.
- **Moves in the desktop app are written to disk** before Puffinote reports them done, so a power cut right after a move doesn't lose it.
- **Right-click menus wait for open dialogs.** Choosing a menu item while a dialog is open no longer acts behind it.

### Bugs fixed

- **Replace** and **Replace All** in the desktop menu bar turn on as soon as the Replace row opens, and the menu updates when you pin or unpin a tab.
- List items indented with tabs, or with tabs and spaces mixed, nest at the right depth.
- In the desktop app, a save checks again just before it writes that the note is still inside a folder you opened.

## 0.2.2

### Improvements

- **Typing is faster in long notes.** Near the top of a 20,000-line note, a keystroke takes about half a millisecond instead of six.
- **The desktop app picks up changes made on other machines.** It reads the notebook again when its window comes back to the front, so edits to a network folder from another computer show up.
- **Git no longer makes Puffinote re-read everything.** Changes inside `.git/` are ignored, and an open note is read again only when its file changed.
- **The Library layout fills in smoothly with thousands of notes.** Each card redraws only when its own details arrive, and a picture is no longer downloaded a second time just to get its size.

### Bugs fixed

- Notes with Windows line endings keep them when you use **Code Block**, **Horizontal Rule** or **Delete Line**, move list items, or drop a picture.
- Shift+Delete cuts the selection on Windows and Linux, so it reaches the clipboard instead of being deleted.
- The Library filter shows every matching note. It used to stop at 500 matches.
- The file tree no longer goes back to an old name when a slow refresh finishes after a rename or move.
- On the NAS server, a save that lost a conflict no longer brings back a folder someone deleted, and a save checks again that it stays inside the notebook folder just before it writes.

## 0.2.1

### Bugs fixed

- The desktop app no longer writes over a file another app saved in the same second.
- After you switch notebooks and choose **Don't Save**, nothing more is written to the old notebook.
- A pasted or dropped picture goes where you pasted it, even if you select something else while it saves. If a picture can't be saved, the status bar says so.
- **Delete Picture** and **Edit Description…** act on the note that shows the picture. The picture preview closes when another note comes to the front.
- In the Library layout, **Rename…** and **Delete…** act on the note in front, and **New Note…** creates it in the folder the note list shows.
- Dropping a note onto a folder that opened while you hovered over it moves the note into that folder.
- The **Settings** dialog saves only the settings you changed, so it doesn't undo changes made elsewhere while it was open.

## 0.2.0

### Before you update

- **The NAS server needs a token to listen on your network.** It used to accept connections from the whole network without one, so anyone on your LAN could read and change your notes. It now refuses to start that way and says how to fix it. Set `PUFFINOTE_TOKEN`, or set `PUFFINOTE_ALLOW_NO_TOKEN=1` if a reverse proxy in front of it already checks who you are.
- **The browser version no longer opens a folder on disk.** That only worked in Chrome and Edge. In every browser, Puffinote now keeps its notebook in the browser's own storage. To work on a folder on disk, use the desktop app.

### What's new

- **Find and replace in a note.** **Find in Note…** (`⌘F`) marks every match, counts them and steps through them with `⌘G` and `⇧⌘G`. **Find and Replace…** (`⌥⌘F`, or `Ctrl+H` on Windows and Linux) adds **Replace** and **Replace All**. `⇧⌘F` searches every note.
- **Save a note as a PDF or a web page.** With **Export as PDF…** (`⌘P`), the desktop app saves the PDF where you choose and a browser opens its print dialog. **Export as HTML…** saves the note in front as one file with its pictures inside.
- **Get deleted notes back on the NAS and in the browser.** Deletes there used to be permanent. Deleted notes and folders now go to the notebook's Trash, with **Undo**, **Show Trash…** to restore them, and **Empty Trash…**.
- **Recover unsaved edits after a crash.** While a note has unsaved changes, Puffinote keeps a copy of the text. If the app or the page crashes, a banner offers to restore it the next time the note opens.
- **Bring notes in and take them out.** **Import Notes…** copies in files or a whole folder in the browser and on a NAS, and on every platform you can drop files from the desktop onto the file tree or the note list. **Download Notebook (.zip)…** saves the whole notebook. Importing never overwrites a note.
- **Open a linked note with `⌘`-click** (`Ctrl`-click on Windows and Linux). It works on Markdown links and `[[wiki links]]`, and goes to the heading if the link names one.
- **Pick up where you left the window.** The desktop app reopens at the size and place you left it.

### Improvements

- **Lists behave like a notes app.** Enter writes one line, and Enter on an empty nested item moves it out one level. Backspace removes a whole marker. Nested numbered lists count a, b, c and then i, ii, iii, and nested bullets change shape by depth.
- **Puffinote opens straight into a notebook.** A browser opens its own notebook, and a NAS server with one folder opens that folder.
- **More ways to move the caret:** by visual row, by screen, and with the macOS Emacs keys (`⌃A`, `⌃E`, `⌃F`, `⌃B`, `⌃N`, `⌃P`).
- **Better with screen readers.** Task checkboxes have names, the caret's line is announced, and Escape then Tab leaves the editor.
- **Faster typing in long notes.** The word count and the Outline wait until you pause, and each keystroke does less work.
- **Large folders list faster** on the NAS server and in the desktop app.
- **The browser is asked to keep your notebook**, so it isn't cleared when the disk runs low.

### Bugs fixed

- Saving never writes over a file another app changed, never empties a hard-linked file, and refuses to replace a read-only one.
- A save and a rename or move of the same note no longer get in each other's way.
- Text you type while another notebook is still opening is no longer dropped: Puffinote asks about it before switching.
- Closing or quitting says why a note that changed on disk wasn't saved.
- On Windows, the desktop app notices changes other apps make in the notebook.
- Deleting a note or folder says what it loses before asking.
- Puffinote never calls a picture unused when it's shown with a wiki embed or an `<img>` tag, when the link writes the name's capitals or accented letters differently from the file, or when a note couldn't be checked. It checks again just before it deletes one.
- A picture that changed on disk, or wasn't there yet, shows up once it's available.
- A settings change no longer undoes one made elsewhere, in another window or by a sync.
- Press-and-hold accents on macOS replace the held letter instead of adding a second one.
- Keys typed during an IME composition, or with AltGr, no longer run commands, and shortcuts with punctuation match the character your keyboard layout types.
- `⌃Tab` and `⌃⇧Tab` switch tabs on macOS, and `Ctrl+W` closes a tab on Windows and Linux instead of the whole window.
- Undo takes back a run of Backspace or Delete, or a held key, in one step.
- `⌘⌫` deletes to the start of the row the caret is on, and leaves a list item's bullet or checkbox alone.
- Backspace between two matching characters, such as brackets, removes both only right after Puffinote added the second one.
- Numbered lists renumber when Cut joins their lines and across blank lines between items.
- Lists and tasks inside a quote show their bullets and checkboxes, and indenting them works.
- Nested list items after a blank line no longer turn into code, and typing `-` under a line no longer flashes it into a heading or a table.
- Headings with closing `#`s, underlined headings in the Outline, and bare URLs with parentheses show correctly.
- Enter and paste keep the note's own line endings.
- A click lands between whole characters, and a drag-selection ends when you let go of the button.
- A file whose bytes don't match its byte-order mark opens read-only instead of being garbled.
- Double-clicking a note on a slow NAS opens it once, not in two tabs.
- Switching notebooks closes any dialog or picture preview left open from the old one, so it can't act on the new one.
- A notebook with folder links that loop back up opens, on a NAS and in the desktop app.
- Search says when it fails, and doesn't show results from an earlier search.
- The desktop app offers to reload its window if the page crashes, and **Check for Updates…** answers while the daily check runs.
- The browser and NAS versions say what they're opening instead of staying blank while they start.
- If you run the `puffinote` command from source, `puffinote html` keeps table alignment, nested list items, indented code and quoted headings, no longer hangs on lines of only spaces, and refuses to write over the note it reads.

## 0.1.0

The first release. Puffinote is a notes app for a folder of Markdown files, on the desktop (macOS, Windows and Linux), in the browser, and on a NAS.

### What's new

- **Write Markdown that's formatted as you type.** Headings, emphasis, lists, quotes, tables, links and pictures show formatted, and the Markdown markers appear when the caret reaches them. **Formatted** shows every marker, and **Raw** shows the plain source.
- **Keep your notes as plain files.** A notebook is a folder and a note is a `.md` file, so any other editor, sync tool or git can use them too.
- **Track tasks with three states:** open, in progress and done. Ticked tasks move below the open ones. `⌥↑` and `⌥↓` move a list item, and `⌥⌘↑` and `⌥⌘↓` move it to the top or bottom of its list.
- **Put pictures in your notes.** Paste or drop a picture to save it in the notebook and link it. Click it to preview it with zoom and pan, or right-click it to rename, copy, open or delete it. Links to a picture follow when you move or rename it, and Puffinote offers to delete pictures no note uses any more.
- **Choose between two layouts.** Use an icon rail with tabs, or a library of folders beside a list of notes. Both come in light and dark, with four accent colours.
- **Find things from the keyboard.** **Go to File…** (`⌘O`) opens any file by name, and the command menu (`⌘K`) lists every command with its shortcut. The sidebar searches every note, filters the file tree and shows an outline of the open note.
- **Edit alongside other apps.** Notes save a second after you stop typing. Changes made by other apps show up without overwriting your edits, and quitting with unsaved changes asks first.
- **Give each notebook its own settings.** They're kept in the notebook's `.puffinote` folder, so they travel with it.
- **Run it on a NAS** with a Docker image you build from the repository. Set an access token (`PUFFINOTE_TOKEN`) when you do: it's optional, and without one anyone on your network can read and change your notes.
- **Hear about new versions.** The desktop app looks for a new release once a day and links to it. It never installs anything by itself.
- If you run Puffinote from its source code, the `puffinote` command-line tool prints a notebook's tree, searches it, and turns a note into an HTML page.
