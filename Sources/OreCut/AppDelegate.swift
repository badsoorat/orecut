import AppKit
import WebKit

@MainActor final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuItemValidation, WKNavigationDelegate {
    private var window: NSWindow!
    private var web: OreCutWebView!
    private let bridge = Bridge()
    private let scheme = SchemeHandler()
    private var quitting = false
    /// The page's header is this tall; the window buttons sit in its middle.
    static let headerHeight: CGFloat = 52

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(scheme, forURLScheme: SchemeHandler.scheme)
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "orecut")
        // Tells the page, before its own script runs, that it is inside the app.
        let info = "window.orecutApp = {version: \(Self.jsString(Self.version))};"
        config.userContentController.addUserScript(WKUserScript(source: info, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        web = OreCutWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 800), configuration: config)
        web.setValue(false, forKey: "drawsBackground")   // no white flash before the dark page paints
        web.isInspectable = UserDefaults.standard.bool(forKey: "WebInspector")
        web.onFolderDrop = { [weak self] path in self?.page("orecutMenu('folder', \(Self.jsString(path)))") }
        bridge.web = web
        web.navigationDelegate = self

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 800),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = "OreCut"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor = NSColor(srgbRed: 0x1c / 255, green: 0x1c / 255, blue: 0x1e / 255, alpha: 1)
        window.minSize = NSSize(width: 760, height: 560)
        window.tabbingMode = .disallowed
        window.isReleasedWhenClosed = false
        window.collectionBehavior.insert(.fullScreenPrimary)
        // An empty toolbar gives the see-through title bar the system's taller height, which centres the close,
        // minimise and zoom buttons in the page's 52 pt header. (Moving the buttons by hand stopped working on
        // macOS 26: the system put the 32 pt title bar back, and the buttons sat 10 pt high.)
        let bar = NSToolbar(identifier: "Main")
        bar.showsBaselineSeparator = false
        window.toolbar = bar
        window.toolbarStyle = .unified
        window.contentView = web
        window.delegate = self
        if !window.setFrameUsingName("Main") { window.center() }
        window.setFrameAutosaveName("Main")

        web.load(URLRequest(url: URL(string: "\(SchemeHandler.scheme)://app/index.html")!))
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
        Updates.shared.start()
        if let news = Updates.justUpdated() {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.showNews(news) }
        }
    }

    static var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev" }
    static func jsString(_ s: String) -> String {
        let data = try? JSONSerialization.data(withJSONObject: [s], options: [.fragmentsAllowed])
        let arr = data.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        return String(arr.dropFirst().dropLast())
    }

    /// Runs a line of the page's own script (menu commands, a dropped folder, full screen).
    private func page(_ js: String) { web.evaluateJavaScript("window.orecutMenu && " + js, completionHandler: nil) }

    // MARK: Testing

    /// For testing a build: ORECUT_TEST=/path/check.js runs that script in the page (it may await; what it returns is
    /// written as JSON to /path/check.js.out) and saves a picture of the page to /path/check.js.png. Only from Terminal.
    /// With ORECUT_TEST_FULLSCREEN=1 the window goes full screen first and the report adds what lies on top of the
    /// header there; then the window leaves full screen and writes where its buttons sit to /path/check.js.exit.out.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let test = ProcessInfo.processInfo.environment["ORECUT_TEST"], !test.isEmpty else { return }
        if ProcessInfo.processInfo.environment["ORECUT_TEST_FULLSCREEN"] == "1" {
            fullScreenTest = test
            window.toggleFullScreen(nil)   // windowDidEnterFullScreen runs the test
        } else {
            runTest(test)
        }
    }
    private var fullScreenTest: String?

    private func runTest(_ test: String) {
        guard let js = try? String(contentsOfFile: test, encoding: .utf8) else { return }
        web.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { result in
            var text: String
            switch result {
            case .success(let v):
                var report: [String: Any] = ["ok": v, "windowButtons": self.windowButtonReport()]
                if self.window.styleMask.contains(.fullScreen) { report["fullScreen"] = self.fullScreenReport() }
                let data = try? JSONSerialization.data(withJSONObject: report, options: [.fragmentsAllowed, .prettyPrinted])
                text = data.flatMap { String(data: $0, encoding: .utf8) } ?? "\(v)"
            case .failure(let e): text = "{\"error\": \(Self.jsString("\(e)"))}"
            }
            try? text.write(toFile: test + ".out", atomically: true, encoding: .utf8)
            self.web.takeSnapshot(with: nil) { image, _ in
                if let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
                    try? png.write(to: URL(fileURLWithPath: test + ".png"))
                }
                if self.fullScreenTest != nil { self.window.toggleFullScreen(nil) }   // windowDidExitFullScreen writes the rest
            }
        }
    }

    /// For ORECUT_TEST_FULLSCREEN: at the header's left, middle and right, the window on top should be this one (the
    /// page), not a bar of the system's; the web view should reach the window's top.
    private func fullScreenReport() -> [String: Any] {
        let f = window.frame, y = f.maxY - Self.headerHeight / 2
        let onTop = [f.minX + 40, f.midX, f.maxX - 40].map {
            NSWindow.windowNumber(at: NSPoint(x: $0, y: y), belowWindowWithWindowNumber: 0) == window.windowNumber
        }
        let others = NSApp.windows.filter { $0 !== window && $0.isVisible }.map {
            "\(type(of: $0)) \(NSStringFromRect($0.frame)) alpha \($0.alphaValue) ignoresMouse \($0.ignoresMouseEvents) seen \($0.occlusionState.contains(.visible))"
        }
        return ["headerOnTop": onTop, "toolbarShown": window.toolbar?.isVisible ?? false, "webGapAtTop": f.height - web.frame.maxY,
                "window": NSStringFromRect(f), "screen": NSStringFromRect(window.screen?.frame ?? .zero), "otherWindows": others]
    }

    /// For ORECUT_TEST: where the close, minimise and zoom buttons sit (their middle should be the header's, 26 pt
    /// from the top, and they should end left of the page's 88 pt inset), and that clicks in and under the header reach
    /// the page.
    private func windowButtonReport() -> [String: Any] {
        guard let close = window.standardWindowButton(.closeButton), let zoom = window.standardWindowButton(.zoomButton),
              let frameView = window.contentView?.superview else { return [:] }
        let r = close.convert(close.bounds, to: nil), right = zoom.convert(zoom.bounds, to: nil).maxX
        let w = window.frame.width, top = window.frame.height, mid = Self.headerHeight / 2   // also just under the header
        let hits = [(w - 40, mid), (w / 2, mid), (w / 2, Self.headerHeight + 8)].map { x, y in
            frameView.hitTest(NSPoint(x: x, y: top - y)).map { "\(type(of: $0))" } ?? "none"
        }
        return ["midYFromTop": window.frame.height - r.midY, "headerMiddle": Self.headerHeight / 2,
                "buttonsLeft": r.minX, "buttonsRight": right, "headerClicksReach": hits]
    }

    // MARK: Quitting saves first

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if quitting || web == nil { return .terminateNow }
        quitting = true
        var answered = false
        let finish = { if !answered { answered = true; NSApp.reply(toApplicationShouldTerminate: true) } }
        // The page writes any unsaved marks into the folder's file, then says it's done; never wait more than 3 s.
        web.callAsyncJavaScript("if (window.orecutFlush) await window.orecutFlush(); return 1;", arguments: [:], in: nil, in: .page) { _ in finish() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { finish() }
        return .terminateLater
    }

    // MARK: Full screen

    // In full screen macOS moves the empty toolbar into a solid bar of its own over the top of the window, which hid
    // the page's header and its buttons. Hidden there, the header shows; the window buttons come down with the menu bar.
    func windowWillEnterFullScreen(_ notification: Notification) {
        window.toolbar?.isVisible = false
        page("orecutMenu('fullscreen', true)")
    }
    func windowWillExitFullScreen(_ notification: Notification) { window.toolbar?.isVisible = true }
    func windowDidExitFullScreen(_ notification: Notification) {
        window.toolbar?.isVisible = true
        page("orecutMenu('fullscreen', false)")
        if let test = fullScreenTest {   // ORECUT_TEST_FULLSCREEN: the buttons should be back in the header's middle
            fullScreenTest = nil
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                let data = try? JSONSerialization.data(withJSONObject: self.windowButtonReport(), options: [.prettyPrinted])
                try? data?.write(to: URL(fileURLWithPath: test + ".exit.out"))
            }
        }
    }
    func windowDidEnterFullScreen(_ notification: Notification) {
        if let test = fullScreenTest { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.runTest(test) } }
    }

    // MARK: Menus

    private func buildMenu() {
        let main = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let m = NSMenu(title: title)
            for i in items { m.addItem(i) }
            let top = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            top.submenu = m
            main.addItem(top)
            return m
        }
        // symbol: an SF Symbol for OreCut's own items. macOS draws icons for its standard items (Hide, Quit, Close,
        // Cut, Copy…) by itself; these match them.
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command,
                  target: AnyObject? = nil, symbol: String? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            i.target = target
            if let symbol { i.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) }
            return i
        }
        let me = self
        _ = menu("OreCut", [
            item("About OreCut", #selector(about), target: me),
            item("Check for Updates…", #selector(Updates.checkForUpdates(_:)), target: Updates.shared, symbol: "arrow.triangle.2.circlepath"),
            item("Install Updates Automatically", #selector(Updates.toggleAutomatic(_:)), target: Updates.shared),
            .separator(),
            item("Hide OreCut", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
            .separator(),
            item("Quit OreCut", #selector(NSApplication.terminate(_:)), "q"),
        ])
        _ = menu("File", [
            item("New Project…", #selector(menuOpen), "o", target: me, symbol: "folder.badge.plus"),
            item("All Projects", #selector(menuHome), "p", [.command, .shift], target: me, symbol: "square.grid.2x2"),
            .separator(),
            item("Show in Finder", #selector(menuReveal), "r", [.command, .shift], target: me, symbol: "folder"),
            item("Copy Edit List", #selector(menuCopy), "c", [.command, .shift], target: me, symbol: "list.clipboard"),
            .separator(),
            item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
        ])
        _ = menu("Edit", [
            item("Undo", #selector(menuUndo), "z", target: me, symbol: "arrow.uturn.backward"),
            item("Redo", #selector(menuRedo), "z", [.command, .shift], target: me, symbol: "arrow.uturn.forward"),
            .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        _ = menu("View", [item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        let windows = menu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
        ])
        let help = menu("Help", [
            item("OreCut Help", #selector(openHelp), target: me, symbol: "questionmark.circle"),
            item("OreCut on GitHub", #selector(openGitHub), target: me, symbol: "arrow.up.right.square"),
        ])
        NSApp.mainMenu = main
        NSApp.windowsMenu = windows
        NSApp.helpMenu = help
    }

    @objc private func menuOpen() { page("orecutMenu('open')") }
    @objc private func menuHome() { page("orecutMenu('home')") }
    @objc private func menuReveal() { page("orecutMenu('reveal')") }
    @objc private func menuCopy() { page("orecutMenu('copy')") }
    @objc private func menuUndo() { page("orecutMenu('undo')") }
    @objc private func menuRedo() { page("orecutMenu('redo')") }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        let open = bridge.state["project"] as? Bool ?? false
        switch item.action {
        case #selector(menuReveal): return open && (bridge.state["folder"] as? Bool ?? false)
        case #selector(menuCopy): return open
        case #selector(menuUndo): return bridge.state["typing"] as? Bool ?? false || (bridge.state["undo"] as? Bool ?? false)
        case #selector(menuRedo): return bridge.state["typing"] as? Bool ?? false || (bridge.state["redo"] as? Bool ?? false)
        default: return true
        }
    }

    @objc private func about() {
        let credits = NSAttributedString(string: "Review a folder of clips, keep the good parts and put them in story order.\nUpdates come from GitHub releases, checked by Sparkle.",
                                         attributes: [.font: NSFont.systemFont(ofSize: NSFont.smallSystemFontSize), .foregroundColor: NSColor.secondaryLabelColor])
        NSApp.orderFrontStandardAboutPanel(options: [.credits: credits])
    }

    @objc private func openHelp() {
        if let url = Bundle.main.url(forResource: "Read Me", withExtension: "txt") { NSWorkspace.shared.open(url) }
    }

    @objc private func openGitHub() { NSWorkspace.shared.open(Updates.repoPage) }

    private func showNews(_ news: (title: String, text: String, page: URL)) {
        let a = NSAlert()
        a.messageText = news.title
        a.informativeText = news.text.isEmpty ? "See what's new on the release page." : news.text
        a.addButton(withTitle: "OK")
        a.addButton(withTitle: "What's New")
        a.beginSheetModal(for: window) { r in if r == .alertSecondButtonReturn { NSWorkspace.shared.open(news.page) } }
    }
}
