// Prints a PDF’s outline as JSON, its entries in order: `xcrun swift e2e/pdfOutline.swift file.pdf`.
// Each entry has its title, its depth (1 at the top) and the page it goes to (1 for the first).
import Foundation
import PDFKit

struct Entry: Encodable {
  let title: String
  let depth: Int
  let page: Int?
}

guard CommandLine.arguments.count == 2,
  let document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))
else {
  FileHandle.standardError.write("usage: pdfOutline.swift <file.pdf>\n".data(using: .utf8)!)
  exit(2)
}

var entries: [Entry] = []
func walk(_ outline: PDFOutline, depth: Int) {
  for i in 0..<outline.numberOfChildren {
    guard let child = outline.child(at: i) else { continue }
    let page = child.destination?.page.map { document.index(for: $0) + 1 }
    entries.append(Entry(title: child.label ?? "", depth: depth, page: page))
    walk(child, depth: depth + 1)
  }
}
if let root = document.outlineRoot { walk(root, depth: 1) }
print(String(data: try JSONEncoder().encode(entries), encoding: .utf8)!)
