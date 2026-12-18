# Changelog

## Unreleased

### What's new

- **Puffinote for iPhone and iPad.** Open any folder from the Files picker, on your iPhone, in iCloud Drive or another provider, and Puffinote keeps it in Recent Notebooks. Saves are atomic and conflicts are caught as on the desktop.
- **Phones.** Puffinote works like Notes on iPhone: Folders, then a folder's notes, then the note, one screen at a time, with **‹** and the edge swipe going back. The note list's filter box finds notes by name or text. The **⋯** button at the top of a note holds its actions: Find in Note, the view, Rename, Move and Delete, and Outline lists its headings. Hold a finger on a note, folder or picture for its menu, and Back closes menus and dialogs.
- **Formatting on a phone.** A bar over the keyboard adds a checklist, a table or a picture from your photos or camera, and ✓ puts the keyboard away. In the iPhone app it replaces the system's ^ ∨ ✓ bar instead of stacking over it. **Aa** swaps the keyboard for the Format sheet: Title, Heading, Subheading and Body, bold, italic, strikethrough, highlight, lists, indents and quotes. When the keyboard leaves little room, as on an iPad mini on its side, the bar becomes one scrolling row of every format button and the tabs step aside while you type, so the note stays in view.
- **iPad.** Upright, a note you pick takes the whole width and the sidebar tucks away until you swipe in from the left edge or tap the sidebar button; on its side, the sidebar and the note sit side by side. Swipe left across the sidebar or the note to hide the sidebar, and right across the note or in from the left edge to bring it back. A **⋯** button opens the command menu without a keyboard, and the Library layout's path bar has the note's actions.
- **Insert Table, Insert Picture…, Indent and Outdent** are in the command menu everywhere.
- **A smaller desktop app.** It now uses the web view that comes with your system instead of a browser of its own, so it takes a fraction of the space and less memory. Your recent notebooks, settings and unsaved text carry over the first time you open it. On a Mac it needs macOS 15.4 or later. On Linux it needs WebKitGTK 4.1 and on Windows WebView2, which Windows 11 has.
- **Close Notebook** in the notebook menu and the command menu goes back to the welcome screen, and Puffinote starts there next time until you open a notebook.

### Improvements

- If the page of a desktop window stops working, Puffinote offers to load it again, and text you hadn't saved comes back from its recovery copy.
- **Rich view is full rich text.** The Markdown markers, `#`, bullets, link addresses, table pipes and code fences no longer show when the caret reaches them; Formatted view still shows them all. Tables are a grid of cells edited in place, clicking or tapping a link offers Open Link, Edit Link… and Remove Link, and Insert Link asks for the text and address. Backspace and Delete act on the text you see.
- Copying text with pictures puts the pictures on the clipboard as pictures too, so apps that don't take formatted text still get them along with the text.
- Swipe two fingers left on a trackpad to hide the sidebar, and right to bring it back.
- On an iPad, Aa, Checklist, Table, Picture and ✓ sit in iOS's own bar over the keys, so a split keyboard no longer covers them: they show above each half.
- On an iPhone, the buttons are bigger and easier to hit: the header icons, the filter box and the checkboxes in a note, and New Folder and Settings now say what they are.
- On a phone, opening a note leaves the keyboard down until you tap in the note, and the welcome screen's Open button is centred and full width.
- Larger text on phones and tablets: notes are 18 px with narrower margins, and lists, headers and menus 16 px.
- On a phone the status bar shows only notices, so the note gets the room. Targets are 44 px, fields don't make iOS zoom, and a tap leaves no hover style behind.

### Bugs fixed

- In Safari, a button you click in a dialog takes the keyboard, so Esc still closes the dialog, and Tab reaches every button and checkbox. Backspace with nothing to delete no longer goes back a page and out of the app.
- In Safari and on iPhone and iPad, typing and finding in a very long note no longer takes seconds a key.
- In Safari and on iPhone and iPad, copying text with pictures puts the pictures on the clipboard, instead of saying it couldn't.
- The system no longer corrects words as you type them in a note.
- Videos in a note play in the desktop app.
- When the system hadn't yet let the desktop app look at a recent notebook's folder, the app could take the notebook for deleted and open an older one instead.
- In Safari on a touch screen, the buttons of the bar over the keyboard work. Before, they did nothing.
- In the iPhone and iPad app, holding the space bar to move the caret works in a note, instead of selecting text in the sidebar.
- On a phone, swiping back to the last screen no longer fades it in twice, and ‹ slides the screen in from the left.
- The iPhone and iPad app shows the puffin icon and launch screen instead of blank placeholders.
- Typing fast on an iPhone no longer drops letters.
- On an iPad the app no longer runs under the status bar and the home indicator.
- A menu opened near the right edge of a touch screen stays on screen, and turning an iPad closes an open menu instead of leaving it at its old spot.
- On an iPad, dragging a tab to a new place, or the caret or the ends of a selection, no longer hides or shows the sidebar.
- On a phone or an iPad, the line you tapped stays in view when the keyboard rises, instead of hiding under it until you type.

## 1.1.0

### Before you update

- **Next Task Status** moved from `⌥⌘L` to `⇧⌘L`, and **Remove Checkbox** no longer has a shortcut: `⌘.` on a task line now takes off the checkbox and keeps the bullet.

### What's new

- Select several rows in the file tree with Shift+click (or `⇧↑` / `⇧↓`) and `⌘`-click or `Ctrl`-click, then delete, move or open them all at once. Their right-click menu offers only what acts on all of them.
- **Undo for files.** With the file tree or the note list in front, `⌘Z` and `⇧⌘Z` undo and redo renames, moves, merges, new notes and folders, deletes, imports and restores from the Trash, as in Finder. The desktop app can undo a delete too: it keeps a copy until the window closes, and says first when a delete is too big for that.
- Drag tabs to reorder them. `⌘`-click or `Ctrl`-click selects several tabs, and `⌘W`, Pin Tab and a drag act on all of them.
- Videos (`.mp4`, `.webm`, `.mov`) linked or embedded in a note play in place with their own controls, in the desktop app and on a NAS.
- **Show in Sidebar** in the right-click menu of a tab or a search result shows that note in the file tree.
- **Open a Markdown file on its own.** The desktop app can be your default app for `.md` files. A file opened from Finder, the Dock or `puffinote Note.md` gets a window of its own with no sidebar or tabs, and nothing is written beside the file.
- **Reopen Closed Tab** (`⇧⌘T`) brings back the last tab you closed, at its old place with its pin, view and caret, even if the note was moved or renamed since.
- **Move To** lists every folder, including ones that already hold an item of the same name. Picking one offers **Rename…** with a free name, and when a folder meets a folder of the same name, **Merge** moves everything across without overwriting anything.
- **Rename…** keeps the extension outside the field, so you only edit the name. **Delete Note…** in the command menu deletes the note in front.
- Fenced code blocks have a **Copy** button at their top right that copies the code between the fences.
- **Keyboard Shortcuts** (Help menu, `⇧⌘/`) lists every shortcut by menu, with a search box. **Press a Key** shows which command a shortcut runs without running it; Esc, the Stop button, closing the window, 20 seconds without a key or any error lets go of the keyboard.

### Improvements

- In any dialog, `⌘↵` (`Ctrl+Enter` off macOS) presses its default button, such as Rename or Done, from whichever field or menu has the keyboard. It never answers a question that deletes something. Keyboard Shortcuts lists it under Dialogs.
- Keyboard focus is always drawn in the app's own accent ring, in light and dark, never the browser's blue outline. The Outline and Recent panels are one Tab stop each; the arrow keys, Home and End move within them.
- With the system's reduced motion setting on, nothing animates: the caret stops blinking, and menus open at once with the keyboard in them.
- The desktop app can no longer be started as a plain Node runtime or with a debugger attached, and it runs only its own unaltered code (Electron fuses).
- The menu bar puts the Window menu before Help.
- Dropdowns, checkboxes and search fields match the rest of the app in light and dark: a dropdown's arrow has room on the right, checkboxes take the accent colour, and with a dark theme chosen in Settings, dropdown lists and scrollbars are dark too.
- The library's note list separates cards with a straight line, inset from both edges, in place of one that curved up at the card's rounded corners.
- **Next Task Status** changes every task in a multi-line selection, not only the one at the caret.
- A numbered item typed (or made with `⌘/`) right above or below a numbered list joins that list, and the list renumbers in the same undo step.
- If you build Puffinote yourself: `just install-cli` puts the `puffinote` command on your PATH, and `just install-desktop` asks before quitting a running Puffinote, then installs the new version and opens it again.

### Bugs fixed

- Clicking a folder to open or close it keeps the keyboard in the file tree, so the arrow keys go on from it.
- macOS dictation (and other input methods) writes into the note as you speak, like typing, instead of in a small box that scrolled out of sight.
- Deleting the selected row in the file tree selects the row below it (or above, at the bottom), as Finder does, instead of nothing.
- Inside a code block, Backspace and Delete take one character at a time. Backspace after a line's `> * ` or `- ` no longer took off the whole "marker", and joining lines no longer renumbered lines that look like a numbered list.
- A selection now shows over code blocks, inline code and highlights; it was hidden behind their backgrounds.
- Show Trash… opens the Trash even when it is empty, saying so, instead of a status-bar line that was easy to miss.
- The rail's notebook button shows one letter for a one-word name ("N" for Notebook), not two that can read as a word ("No").
- The desktop welcome screen fills the window, centred, without grey strips on the right and bottom.
- In the browser and on a NAS, the window no longer cuts off the bottom of the app (the Settings button and the view switcher).
- On a phone, the Files panel moves out of the way when a note opens; a rail button brings it back.
- Search results show each line as the note reads, without Markdown markers such as `**`, `- [ ]` and link targets.
- An open dialog keeps the keyboard: choosing Filter and then Delete… quickly could leave typing in the Filter box behind the Delete question.
- A picture now acts as one character: it is selected and highlighted whole, Shift+↑/↓ step past tall pictures, Backspace and Delete remove it whole, and copying just a picture copies the picture itself.
- The caret after a picture sits at its bottom right.
- Move To offers to merge into a folder whose name differs only in case.
- A reopened or newly opened tab scrolls into view in the tab strip.
- Open in Default App on several selected files opens every one of them, not just the first.
- Deleting on the desktop says what moved to the Trash, with Undo, as the browser and NAS did.

## 1.0.0

Puffinote 1.0.0 is the first stable release.

### Bugs fixed

- A second new note or folder given the same name before the first one appeared, or a rename onto that name, now says the name already exists instead of showing a save error.
- Renaming or moving something you had just deleted no longer shows an error, and a delete asked for right after a rename deletes the renamed item.
- A note deleted just before you closed the page is no longer looked for when the notebook opens again.
- A new note given the name of an item you were restoring from the Trash at that moment now says the name already exists instead of showing a save error.

## 0.2.4

### What's new

- **Copy takes pictures along.** Copying a selection now puts it on the clipboard as formatted text too, so it pastes into Word, OneNote, Mail or Google Docs with its bold, lists and headings, and the pictures in it go along as pictures, not links. Puffinote and plain-text apps still get the Markdown.
- **Selected pictures are highlighted.** A picture inside the selection is covered with the selection colour, so you can see it will be copied along with the text.
- **`![[name.png]]` pictures export as pictures** in Export as HTML and Export as PDF, not as their text.
- **Recent Notebooks menu.** Click the notebook's initials at the top of the rail to switch to a notebook you opened before, reveal the notebook’s folder in Finder or Explorer, or open another one. Notebooks whose folder you deleted drop off the list when Puffinote starts; ones on an unplugged drive or a server that's off stay.
- **Pictures embedded as `![[name.png]]`** (as other Markdown apps paste them) are drawn as pictures, found by name wherever they are in the notebook. `![[name.png|300]]` draws one 300 px wide.

### Improvements

- **Search is faster and finds more.** Puffinote keeps an index of your notes, so a search only reads the notes that changed since the last one, and a reopened notebook starts from the saved index. Search now matches words in any order ("budget march" finds "the March budget"), at the start of words, ignoring accents. Put a phrase in quotes to find it as typed. The best matches come first. The Library's Filter box reads from the same index.
- **Bullets look like OneNote's.** Each nesting level has its own shape: disc, circle, square, open square, diamond, open diamond, triangle, dash, then small diamonds. They are drawn at one size, so no level looks bigger or bolder than another.
- **Tab and Shift+Tab move the highlight** in the command menu, Go to File and Move To, as ↓ and ↑ do.
- **Shift+Tab on a top-level list item turns it into a plain line**, taking off its bullet, number or checkbox, as Backspace at the start of its text does.
- The NAS server reads its port from `PUFFINOTE_PORT`, like its other settings. `PORT` still works when that is unset, so existing Docker setups keep running.

### Bugs fixed

- On a slow NAS, renaming or moving a folder while a new note in it was still being written, or renaming a note again before the first rename landed, no longer fails with a “not found” error. The note ends up where you asked.
- ⌘Z in a dialog's empty text box (New Folder's name, say) does nothing. Before, it could undo the last typing in the note behind the dialog and move the keyboard there.
- A dialog opened while a new note was still being saved (Quick Open on a slow NAS, say) keeps the keyboard. Before, the new note took it, and keys went into the note behind the dialog.
- A dialog opened while a new folder was still being made (the command menu on a slow NAS, say) keeps the keyboard. Before, the file tree took it.
- If the NAS stops answering, a save, read or move fails after 20 seconds with “The server didn't answer within 20 seconds.” Before, it could wait forever.
- The desktop app opens a folder it's launched with (from Finder, the Dock or the command line) instead of reopening the last notebook.
- Pasting or dropping a picture with the caret at the very end of a note saves the picture and links it. Before, the file was saved but no link went into the note.

## 0.2.3

### Improvements

- **Headings inside quotes look like headings.** A line such as `> ## Note` is drawn at heading size in the editor, and the export drops its closing `#` marks as it does for other headings.
- **Moves in the desktop app are written to disk** before Puffinote reports them done, so a power cut right after a move doesn't lose it.
- **Right-click menus wait for open dialogs.** Choosing a menu item while a dialog is open no longer acts behind it.

### Bugs fixed

- **Edit > Replace** in the desktop menu turns on as soon as the Replace row opens, and the menu updates when you pin or unpin a tab.
- List items indented with tabs nest at the right depth, with each tab counting to the next tab stop.
- In the desktop app, a save checks again just before it writes that the note is still inside a folder you opened.

## 0.2.2

### Improvements

- **Typing is faster in long notes.** Near the top of a 20,000-line note, a keystroke takes about half a millisecond instead of six.
- **The desktop app picks up changes made on other machines.** It reads the notebook again when its window comes back to the front, so edits to a network folder from another computer show up.
- **Git no longer makes Puffinote re-read everything.** Changes inside `.git/` are ignored, and an open note is read again only when its file changed.
- **The Library layout fills in smoothly with thousands of notes.** Each card redraws only when its own details arrive, and pictures are no longer downloaded in full just to get their size.

### Bugs fixed

- Notes with Windows line endings keep them when you use **Code Block**, **Horizontal Rule**, **Delete Line**, move list items, or drop a picture.
- Shift+Delete cuts the selection on Windows and Linux, so it reaches the clipboard instead of being deleted.
- The Library filter shows every matching note, not just the first 500.
- A rename or move no longer gets undone by a slower refresh that finished after it.
- On the NAS server, a save that lost a conflict no longer brings back a folder someone deleted, and a save checks again that it stays inside the notebook folder just before it writes.

## 0.2.1

### Bugs fixed

- A pasted or dropped picture goes where you pasted it, even if you select something else while it saves, and a picture that can't be saved is said in the status bar.
- **Delete Picture** and **Edit Description…** act on the note that shows the picture. The picture preview closes when another note comes to the front.
- The desktop app no longer writes over a file another app saved in the same second.
- After you switch notebooks and choose **Don't Save**, nothing more is written to the old notebook.
- Dropping a note onto a folder that opened while you hovered over it moves the note into that folder.
- In the Library layout, commands act on the note in front.
- The **Settings** dialog saves only the settings you changed, so it doesn't undo changes made elsewhere while it was open.

## 0.2.0

### Before you update

- **The NAS server needs a token to listen on your network.** It used to accept connections from the whole network without one, so anyone on your LAN could read and change your notes. It now refuses to start that way and says how to fix it. Set `PUFFINOTE_TOKEN`, or set `PUFFINOTE_ALLOW_NO_TOKEN=1` if a reverse proxy in front of it already checks who you are.
- **The browser version no longer opens a folder on disk.** That only worked in Chrome and Edge. In every browser, Puffinote now keeps its notebook in the browser's own storage. To work on a folder on disk, use the desktop app.

### What's new

- **Find and Replace.** **Find in Note…** (`⌘F`) marks every match, counts them and steps through them with `⌘G` and `⇧⌘G`. `⌥⌘F` adds **Replace** and **Replace All**, and `⇧⌘F` searches every note.
- **Print or save as PDF** (`⌘P`). The desktop app saves the note as a PDF where you choose; a browser opens its print dialog. **Export as HTML** saves the note in front as a standalone page.
- **A Trash on the NAS and in the browser.** Deleted notes and folders go to the notebook's Trash, with **Undo**, **Show Trash** to restore them, and **Empty Trash**.
- **Recovery of unsaved edits.** While a note has unsaved changes, Puffinote keeps a copy of the text. If the app or the page crashes, a banner offers to restore it the next time the note opens.
- **Download Notebook** saves the browser notebook as a .zip, and **Import Notes…** brings in Markdown files or a whole folder. You can also drop files from the desktop onto the window.
- **Open a linked note with ⌘-click.**
- **The desktop app reopens its window** at the size and place you left it.
- **Starting is quicker.** The browser opens straight into its notebook, and a NAS server with one folder opens that folder.

### Improvements

- **Lists behave like a notes app.** Enter writes one line, and Enter on an empty nested item moves it out one level. Backspace removes a whole marker. Nested numbered lists count a, b, c and then i, ii, iii, and nested bullets change shape by depth.
- **More ways to move the caret:** by visual row, by screen, and with the macOS Emacs keys (`⌃A`, `⌃E`, `⌃F`, `⌃B`, `⌃N`, `⌃P`).
- **Better with screen readers.** Task checkboxes have names, the caret's line is announced, and Escape then Tab leaves the editor.
- **Faster typing in long notes.** The word count, the Outline and find marks update less often and do less work.
- **Larger folders list faster** on the NAS server.
- **The browser asks to keep its notebook**, so it isn't cleared when the disk runs low.

### Bugs fixed

- Press-and-hold accents on macOS replace the held letter instead of adding a second one.
- Keys typed during an IME composition, or with AltGr, no longer run commands, and shortcuts with punctuation match the character your keyboard layout types.
- Undo takes back a run of Backspace or Delete, or a held key, in one step.
- Cut that joins list lines renumbers the list, and indenting list items inside a quote works.
- Enter and paste keep the note's own line endings.
- `⌃Tab` and `⌃⇧Tab` switch tabs on macOS, and `Ctrl+W` closes a tab on Windows and Linux.
- A click lands between whole characters, and a drag-selection ends when you let go of the button.
- Saving never writes over a file another app changed, never empties a hard-linked file, and refuses to replace a read-only one.
- A save and a rename or move of the same note no longer get in each other's way, and closing or quitting says why a note that changed on disk wasn't saved.
- Deleting a note or folder says what it loses before asking.
- Puffinote never calls a picture unused when it's shown with a wiki embed or an `<img>` tag, or when a note couldn't be checked.
- HTML export keeps table alignment, nested list items, indented code, quoted headings and paragraphs, and no longer hangs on lines of only spaces.
- Headings with closing `#`s, setext headings in the Outline, and bare URLs with parentheses show correctly.
- A file whose bytes don't match its byte-order mark opens read-only instead of being garbled.
- The desktop app reloads its window if the page crashes, and **Check for Updates…** answers while the daily check runs.
- Search shows when it fails, and doesn't show results from an earlier search.
- A NAS folder with links that loop back up no longer lists forever.

## 0.1.0

The first release. Puffinote is a notes app for a folder of Markdown files, on the desktop (macOS, Windows and Linux), in the browser, and on a NAS.

- **A live-preview editor.** Headings, emphasis, lists, quotes, tables, links and pictures show formatted as you type, and the Markdown markers appear when the caret reaches them. **Formatted** and **Raw** views show more of the source.
- **Tasks with three states**: open, in progress and done. Ticked tasks move below the open ones. List items move with `⌥↑` and `⌥↓`, and to the top or bottom of their list with `⌥⌘↑` and `⌥⌘↓`.
- **Pictures.** Paste or drop a picture to save it in the notebook and link it. Click one to preview it with zoom and pan. Its menu renames, copies, opens or deletes it, and Puffinote offers to delete pictures no note uses any more.
- **Two layouts.** An icon rail with tabs, or a library of folders beside a list of notes.
- **Finding things.** Quick Open (`⌘O`), search across every note, a tree filter, an outline of the open note, and a command menu (`⌘K`) that lists every command with its shortcut.
- **Safe with your files.** Notes save a second after you stop typing, writes are atomic, and changes made by other apps show up without overwriting your edits. Quitting with unsaved changes asks first.
- **Settings per notebook**, kept in the notebook's `.puffinote` folder so they travel with it.
- **Export to HTML**, and a `puffinote` command-line tool that prints a notebook's tree, searches it, and turns a note into HTML.
- **A NAS server** in a Docker image you build from the repository, with an optional access token and protection against DNS rebinding.
- **Update check.** The desktop app looks for a new release once a day and links to it. It never installs anything by itself.
