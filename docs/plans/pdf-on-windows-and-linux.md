# Export as PDF on Windows and Linux

On a Mac, Export as PDF lays the note out in a hidden web view of its own (`apps/desktop/src-tauri/src/pdf.rs`) and writes the file where you choose. On Windows and Linux, `save_pdf` refuses, and the page opens the print dialog instead, where "Save as PDF" or "Print to File" makes the PDF. The automatic update check is also a Help menu item there rather than a checkbox in the app menu, because those systems have no app menu.

Nobody can try a Windows or Linux build by hand right now, so each step is checked on GitHub's Windows and Linux runners with the desktop scenarios, not by eye.

- [ ] **1. Windows.** WebView2 can write a PDF without a dialog (`ICoreWebView2_7::PrintToPdf`). Load the note's print HTML in a hidden web view and write the file atomically where the save dialog says. Check whether it can also make an outline of the headings, as the Mac export does.
- [ ] **2. Linux.** WebKitGTK prints to a file without a dialog through `WebKitPrintOperation` with GTK print settings that set the output to a PDF file.
- [ ] **3. Check it.** Run the desktop scenario for Export as PDF on the Windows and Linux runners, with the check workflow started by hand, and compare the page count with the Mac's for the same note.

Cellestra has the same plan for its sheets (`docs/plans/pdf-on-windows-and-linux.md` in that repo).
