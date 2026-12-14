import AppKit

// OreCut: review a folder of clips, keep the good parts, put them in story order.
// The window is one web view (web/index.html, served by SchemeHandler); files, folders and saving go through Bridge.
MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.setActivationPolicy(.regular)
    withExtendedLifetime(delegate) { app.run() }
}
