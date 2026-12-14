import AppKit
import WebKit

/// The page's web view, plus two things a web page can't do by itself in a Mac window:
/// - the empty parts of the page's header move the window (and a double click zooms it, as in any title bar);
/// - a folder dragged in from Finder opens as a project (the page alone would get its files but not where they are).
final class OreCutWebView: WKWebView {
    /// The header's height and the places in it that are buttons (from the page, top-left origin, in points).
    var dragHeight: CGFloat = 0
    var holes: [NSRect] = []
    var onFolderDrop: ((String) -> Void)?
    private var folderDrag = false

    private func topLeft(_ event: NSEvent) -> NSPoint {
        let p = convert(event.locationInWindow, from: nil)
        return NSPoint(x: p.x, y: isFlipped ? p.y : bounds.height - p.y)
    }

    override func mouseDown(with event: NSEvent) {
        let p = topLeft(event)
        if p.y >= 0, p.y < dragHeight, !holes.contains(where: { $0.contains(p) }), let w = window {
            if event.clickCount == 2 {
                switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") ?? "Maximize" {
                case "Minimize": w.performMiniaturize(nil)
                case "None": break
                default: w.performZoom(nil)
                }
            } else {
                w.performDrag(with: event)
            }
            return
        }
        super.mouseDown(with: event)
    }

    private func folder(_ info: NSDraggingInfo) -> String? {
        guard let urls = info.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL],
              urls.count == 1 else { return nil }
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: urls[0].path, isDirectory: &isDir), isDir.boolValue else { return nil }
        return urls[0].path
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        folderDrag = folder(sender) != nil
        return folderDrag ? .copy : super.draggingEntered(sender)
    }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        folderDrag ? .copy : super.draggingUpdated(sender)
    }
    override func draggingExited(_ sender: NSDraggingInfo?) {
        if folderDrag { folderDrag = false } else { super.draggingExited(sender) }
    }
    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        folderDrag ? true : super.prepareForDragOperation(sender)
    }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        guard folderDrag else { return super.performDragOperation(sender) }
        guard let path = folder(sender) else { return false }
        onFolderDrop?(path)
        return true
    }
    override func concludeDragOperation(_ sender: NSDraggingInfo?) {
        if folderDrag { folderDrag = false } else { super.concludeDragOperation(sender) }
    }
}
