import AppKit
import Sparkle

// Updates with Sparkle, from this repo's GitHub releases. Each release carries appcast.xml (the version list) and the
// new app in a ZIP signed with the update key, whose public half is SUPublicEDKey in Info.plist; Sparkle refuses
// anything else, and an app not signed with the same certificate. It checks once a day, downloads quietly and
// installs when OreCut quits (OreCut > Install Updates Automatically turns that off).
// A copy built without the update key (anyone's own build) has no updater and no update menu.

@MainActor final class Updates: NSObject, SPUUpdaterDelegate, NSMenuItemValidation {
    static let shared = Updates()
    static let repo = "badsoorat/orecut"
    static var repoPage: URL { URL(string: "https://github.com/\(repo)")! }
    private(set) var controller: SPUStandardUpdaterController?

    private var configured: Bool {
        let key = Bundle.main.object(forInfoDictionaryKey: "SUPublicEDKey") as? String ?? ""
        return !key.isEmpty && Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") != nil
    }

    func start() {
        guard controller == nil, configured else { return }
        controller = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: self, userDriverDelegate: nil)
    }

    @objc func checkForUpdates(_ sender: Any?) { controller?.checkForUpdates(sender) }

    @objc func toggleAutomatic(_ sender: Any?) {
        guard let u = controller?.updater else { return }
        let on = !u.automaticallyDownloadsUpdates
        u.automaticallyChecksForUpdates = on || u.automaticallyChecksForUpdates
        u.automaticallyDownloadsUpdates = on
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        item.isHidden = controller == nil
        guard let u = controller?.updater else { return false }
        if item.action == #selector(toggleAutomatic(_:)) {
            item.state = u.automaticallyDownloadsUpdates ? .on : .off
            return true
        }
        return u.canCheckForUpdates
    }

    /// A test copy reads a local version list instead of GitHub's (updates still need the update key's signature).
    nonisolated func feedURLString(for updater: SPUUpdater) -> String? {
        ProcessInfo.processInfo.environment["ORECUT_FEED_URL"]
    }

    /// The first start of a newer version: the short list built into the app ("Whats New.txt", from
    /// release-notes/VERSION-short.md) and the release page with the full notes.
    static func justUpdated() -> (title: String, text: String, page: URL)? {
        let now = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
        let before = UserDefaults.standard.string(forKey: "lastRunVersion")
        UserDefaults.standard.set(now, forKey: "lastRunVersion")
        guard let before, before.compare(now, options: .numeric) == .orderedAscending else { return nil }
        let list = Bundle.main.url(forResource: "Whats New", withExtension: "txt").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
        let lines = list.split(separator: "\n").compactMap { $0.hasPrefix("- ") ? "• " + $0.dropFirst(2) : nil }
        return ("OreCut is updated to \(now)", lines.joined(separator: "\n"),
                URL(string: "https://github.com/\(repo)/releases/tag/v\(now)")!)
    }
}
