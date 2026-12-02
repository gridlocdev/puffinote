# Features

Puffinote is a notes app for a folder of Markdown files. A notebook is a folder, a note is a `.md` file, and the app keeps no database, so your notes work in any other editor, sync tool or git.

![Puffinote on macOS in the dark theme, with the Puffins note open in the live-preview editor beside the file tree. The note shows a heading, formatted text, a photo of a puffin, a quote, a checklist with tasks in three states and a table.](images/notebook.webp)

## Formatting as you type

Headings, emphasis, lists, quotes, tables and pictures show formatted, and in **Rich** view the Markdown never shows, even where you type: tables are a grid of cells you edit in place, and tapping a link offers Open Link, Edit Link… and Remove Link. Switch to **Formatted** to see every marker, or **Raw** for the plain source. The view switcher is at the right of the status bar, and on a phone in the **⋯** Note Actions menu.

## Tasks with three states

A task is `[ ]` open, `[/]` in progress or `[x]` done. A click on the box completes it, and ticked tasks move below the open ones. `⇧⌘L` steps every selected task to the next state, and `⌘.` turns a task back into a plain bullet. `⌥↑` and `⌥↓` move a list item, and `⌥⌘↑` and `⌥⌘↓` move it to the top or bottom of its list.

## Pictures in your notes

Paste or drop a picture and Puffinote saves it in the notebook and links it. Click a picture to see it full size with zoom and pan, or right-click it to rename, copy or delete it. Puffinote offers to delete pictures that no note uses any more. Pictures embedded as `![[name.png]]`, as other Markdown apps paste them, are drawn too, wherever the file is in the notebook. Copy a selection with pictures in it and the pictures go on the clipboard as pictures, with the formatted text around them, so they paste into Word, OneNote or Mail. Select just a picture and Copy puts the picture itself on the clipboard, for apps that take an image. Videos (`.mp4`, `.webm`, `.mov`) linked or embedded the same way play in the note with their own controls, and GIFs animate. In a note a picture acts as one character: Backspace or Delete next to it removes it whole, and Shift+arrows or a drag select it whole, tinted like the text around it.

## Two layouts

The **Layout** setting picks one of two layouts:

- **Icon rail:** an icon rail with a floating panel (Files, Filter, Search, Outline and Recent) and notes in tabs. Drag tabs to reorder them, and `⌘`-click or `Ctrl`-click several to close, pin or move them together.
- **Library:** a library of folders beside a list of notes, one note at a time.

On a Mac trackpad, swipe two fingers left to hide the sidebar and right to bring it back.

## Finding things

`⌘O` opens any file by name. The sidebar searches every note, filters the tree by name, and outlines the open note. Right-click a tab or a search result and choose **Show in Sidebar** to find it in the file tree. `⌘K` opens the command menu, which lists every command with its shortcut, and everything works from the keyboard. Keyboard Shortcuts (`⇧⌘/`, or the Help menu) lists them all, and Press a Key shows which command any shortcut runs. See [Controls](controls.md) for every shortcut.

## Keeping up with the folder

Notes save a second after you stop typing, and every save is atomic. Changes made by other apps show up, and a note you are editing is never overwritten without asking. With the file tree in front, `⌘Z` takes back the last rename, move, new note, delete or import, and `⇧⌘Z` does it again; a deleted file comes back from the Trash. Closing, switching notebooks and quitting all ask first when there are unsaved changes.

## On a phone

On a phone, or in the iPhone app, Puffinote works like Notes on iPhone: one screen at a time. Folders lists All notes, Pinned, Recent and your folders; tap one for its notes, with a filter box that searches names and text, and tap a note to read it. **‹** at the top, or a swipe from the left edge, goes back. The keyboard stays down until you tap in the note. The **⋯** button at the top of a note holds its actions, as Notes on iPhone does: Find in Note, the view, Rename, Move and Delete. Hold the space bar to move the caret through the note, as in Notes. While you type, a bar over the keyboard adds a checklist, a table or a picture, and **Aa** swaps the keyboard for the Format sheet: Title, Heading, Subheading or Body, bold, italic, strikethrough, highlight, code, links, lists, indents and quotes. The status bar keeps out of the way and only shows notices. Hold a finger on a note in the list, a folder or a picture for its menu, and Back closes menus and dialogs. On the Folders screen, the notebook's name switches or closes notebooks and **⋯** opens the command menu.

## On an iPad

An iPad keeps the layout you chose, with text and buttons sized for a finger. Upright, a note you pick takes the whole width: the sidebar (or the Library's folders and note list) tucks away, and a swipe in from the left edge of the screen, or the sidebar button in the rail (at the left of the path bar in the Library layout), brings it back. Turn the iPad on its side and the sidebar and the note sit side by side again. On any iPad, swipe left across the sidebar or the note to hide the sidebar, and right across the note (or the rail, or in from the left edge) to bring it back, as in Bear. In the iOS app, the keyboard bar's buttons sit in iOS's own bar over the keys, so they stay above each half of a split keyboard. Elsewhere, while you type, the keyboard bar takes the status bar's place (on an iPad mini on its side, where the keyboard leaves little room, it becomes one scrolling row of every format button instead of the Format sheet), and a note squeezed beside the sidebar keeps its view buttons but drops the line and word count. Menus open beside what you held, with nothing marked as chosen, and close when you turn the iPad. With no keyboard for ⌘K, the **⋯** button in the rail (or under the Library's folders) opens the command menu, and in the Library layout the **⋯** at the right of the path bar holds the note's actions. Nothing sits under the status bar or the home indicator.

## Settings per notebook

Puffinote stores each notebook's settings in a `.puffinote` folder inside the notebook, so they travel with the folder.

## Desktop, browser and NAS

The same app runs in all three, and on iPhone and iPad. The desktop app opens any folder on disk and watches it for changes. Close Notebook, in the notebook menu, goes back to the welcome screen. It can also be your default app for Markdown files: a file opened from Finder, Explorer or `puffinote Note.md` gets a window that edits just that file. In a browser it keeps notes in the browser's private storage; try it at [gridloc.dev/apps/puffinote](https://gridloc.dev/apps/puffinote/). On a NAS, a small server shows the folders you choose to any browser on your network. The iOS app opens any folder you pick in the Files picker, on your iPhone, in iCloud Drive or another provider. See [Getting started](getting-started.md) for each one.
