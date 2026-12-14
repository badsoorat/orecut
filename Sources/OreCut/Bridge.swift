import AppKit
import WebKit

/// What the page asks the app for: `window.webkit.messageHandlers.orecut.postMessage({cmd, ...})` returns a promise
/// with the answer, or rejects with a short code (ENOENT, EACCES, ENOSPC, missing, …).
/// Files are touched only where the page points: a folder the person picked or dragged in, and the project's save file.
@MainActor final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var web: OreCutWebView?
    /// The page's state, for the menus: project open, folder known, undo/redo possible, typing in a field.
    private(set) var state: [String: Any] = [:]
    /// The open project's folder, watched so the page hears when clips come or go.
    private var watcher: FolderWatch?
    private var settle: DispatchWorkItem?

    struct Failure: Error { let code: String }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            replyHandler(nil, "bad-message"); return
        }
        let str = { (k: String) -> String in body[k] as? String ?? "" }
        switch cmd {
        case "pick":
            pick(message: str("message"), at: body["at"] as? String, reply: replyHandler)
        case "scan":
            background(replyHandler) { try Folder.scan(str("path")) }
        case "read":
            let path = str("path")
            background(replyHandler) { try String(contentsOfFile: path, encoding: .utf8) }
        case "write":
            // Written to a temporary file beside it, then swapped in: a crash never leaves half a file.
            let path = str("path"), text = str("text")
            background(replyHandler) { try Data(text.utf8).write(to: URL(fileURLWithPath: path), options: .atomic); return true }
        case "rename":
            let from = str("from"), to = str("to")
            background(replyHandler) { try FileManager.default.moveItem(atPath: from, toPath: to); return true }
        case "exists":
            replyHandler(FileManager.default.fileExists(atPath: str("path")), nil)
        case "watch":                       // the open project's folder; "" when none is open
            watch(str("path"))
            replyHandler(true, nil)
        case "reveal":
            let url = URL(fileURLWithPath: str("path"))
            if FileManager.default.fileExists(atPath: url.path) { NSWorkspace.shared.activateFileViewerSelecting([url]); replyHandler(true, nil) }
            else { replyHandler(nil, "ENOENT") }
        case "copy":
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(str("text"), forType: .string)
            replyHandler(true, nil)
        case "drag":
            web?.dragHeight = CGFloat(body["h"] as? Double ?? 0)
            web?.holes = (body["holes"] as? [[Double]] ?? []).compactMap { r in r.count == 4 ? NSRect(x: r[0], y: r[1], width: r[2], height: r[3]) : nil }
            replyHandler(true, nil)
        case "state":
            state = body
            web?.window?.title = (body["name"] as? String).map { $0.isEmpty ? "OreCut" : $0 } ?? "OreCut"
            replyHandler(true, nil)
        case "list.load":
            background(replyHandler) {
                if let text = try? String(contentsOf: Self.listFile, encoding: .utf8) { return text }
                return NSNull()
            }
        case "list.save":
            let text = str("text")
            background(replyHandler) {
                try FileManager.default.createDirectory(at: Self.listFile.deletingLastPathComponent(), withIntermediateDirectories: true)
                try Data(text.utf8).write(to: Self.listFile, options: .atomic)
                return true
            }
        default:
            replyHandler(nil, "unknown-command")
        }
    }

    /// The list of projects, kept by the app as well as by the page, so it survives the web view's storage being cleared.
    /// For testing a build: ORECUT_LIST=/path/projects.json keeps a test copy's list apart from the real one.
    nonisolated static var listFile: URL {
        if let test = ProcessInfo.processInfo.environment["ORECUT_LIST"], !test.isEmpty { return URL(fileURLWithPath: test) }
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("OreCut", isDirectory: true).appendingPathComponent("projects.json")
    }

    /// Watches one folder at a time. Changes come in bursts (a clip being copied keeps changing), so the page hears
    /// once, when the folder has been quiet for a moment.
    private func watch(_ path: String) {
        watcher?.stop(); watcher = nil
        settle?.cancel(); settle = nil
        guard !path.isEmpty else { return }
        watcher = FolderWatch(path: path) { [weak self] in
            MainActor.assumeIsolated {   // FolderWatch calls back on the main queue
                guard let self else { return }
                self.settle?.cancel()
                let tell = DispatchWorkItem { [weak self] in
                    MainActor.assumeIsolated { _ = self?.web?.evaluateJavaScript("window.orecutMenu && orecutMenu('folder-changed')", completionHandler: nil) }
                }
                self.settle = tell
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: tell)
            }
        }
    }

    private func pick(message: String, at: String?, reply: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.canCreateDirectories = false
        panel.prompt = "Open"
        panel.message = message.isEmpty ? "Choose a folder of clips." : message
        if let at, FileManager.default.fileExists(atPath: at) { panel.directoryURL = URL(fileURLWithPath: at) }
        let done = { (r: NSApplication.ModalResponse) in
            if r == .OK, let url = panel.url { reply(["path": url.path, "name": url.lastPathComponent], nil) } else { reply(NSNull(), nil) }
        }
        if let w = web?.window { panel.beginSheetModal(for: w, completionHandler: done) } else { done(panel.runModal()) }
    }

    /// File work runs off the main thread; the answer goes back on it.
    private func background(_ reply: @escaping @MainActor @Sendable (Any?, String?) -> Void, _ work: @escaping @Sendable () throws -> Any) {
        DispatchQueue.global(qos: .userInitiated).async {
            let result: Result<Any, Error> = Result { try work() }
            let boxed = UncheckedBox(result)
            DispatchQueue.main.async {
                switch boxed.value {
                case .success(let v): reply(v, nil)
                case .failure(let e): reply(nil, Self.code(e))
                }
            }
        }
    }

    nonisolated static func code(_ error: Error) -> String {
        if let f = error as? Failure { return f.code }
        let e = error as NSError
        if e.domain == NSCocoaErrorDomain {
            switch e.code {
            case NSFileNoSuchFileError, NSFileReadNoSuchFileError: return "ENOENT"
            case NSFileReadNoPermissionError, NSFileWriteNoPermissionError: return "EACCES"
            case NSFileWriteOutOfSpaceError: return "ENOSPC"
            case NSFileWriteVolumeReadOnlyError: return "EROFS"
            case NSFileWriteFileExistsError: return "EEXIST"
            default: break
            }
        }
        if e.domain == NSPOSIXErrorDomain, let c = POSIXErrorCode(rawValue: Int32(e.code)) { return "\(c)" }
        return "error-\(e.code)"
    }
}

/// Carries a value across threads where the compiler can't see it is safe (it is handed over once, never shared).
struct UncheckedBox<T>: @unchecked Sendable { let value: T; init(_ v: T) { value = v } }
