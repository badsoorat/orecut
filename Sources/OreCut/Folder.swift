import CoreServices
import Foundation

/// A folder of clips: its videos (with length and recording time from each file's own header) and its save file.
enum Folder {
    static let videoTypes: Set<String> = ["mov", "mp4", "m4v"]
    static let saveName = "orecut.json"

    static func scan(_ path: String) throws -> [String: Any] {
        let root = URL(fileURLWithPath: path).standardizedFileURL
        var isDir: ObjCBool = false
        guard !path.isEmpty, FileManager.default.fileExists(atPath: root.path, isDirectory: &isDir), isDir.boolValue else {
            throw Bridge.Failure(code: "missing")
        }
        let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
        guard let walk = FileManager.default.enumerator(at: root, includingPropertiesForKeys: keys,
                                                        options: [.skipsHiddenFiles, .skipsPackageDescendants]) else {
            throw Bridge.Failure(code: "EACCES")
        }
        let base = root.path.hasSuffix("/") ? root.path : root.path + "/"
        var found: [(url: URL, rel: String, size: Int, modified: Date?)] = []
        for case let url as URL in walk {
            guard videoTypes.contains(url.pathExtension.lowercased()), !url.lastPathComponent.hasPrefix("._"),
                  let v = try? url.resourceValues(forKeys: Set(keys)), v.isRegularFile == true else { continue }
            let rel = url.path.hasPrefix(base) ? String(url.path.dropFirst(base.count)) : url.lastPathComponent
            found.append((url, rel, v.fileSize ?? 0, v.contentModificationDate))
        }
        found.sort { $0.rel.localizedStandardCompare($1.rel) == .orderedAscending }

        // Each file's header is a few small reads; read several at once.
        let out = UncheckedBox(NSMutableArray(capacity: found.count))
        for _ in found { out.value.add(NSNull()) }
        let lock = NSLock()
        DispatchQueue.concurrentPerform(iterations: found.count) { i in
            let f = found[i]
            let m = MovInfo.read(f.url)
            let rec: Any = m?.rec ?? f.modified.map(iso) ?? NSNull()
            let item: [String: Any] = ["name": f.url.lastPathComponent, "rel": f.rel, "file": f.url.path,
                                       "size": f.size, "dur": m?.dur ?? 0, "rec": rec]
            lock.lock(); out.value[i] = item; lock.unlock()
        }
        let doc = try? String(contentsOf: root.appendingPathComponent(saveName), encoding: .utf8)
        return ["path": root.path, "name": root.lastPathComponent, "files": out.value, "doc": doc ?? NSNull()]
    }

    static func iso(_ d: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.string(from: d)
    }
}

/// Watches a project's folder, subfolders too, and calls back on the main queue when a clip or a folder in it is
/// added, removed, renamed or written to. The save file, hidden files and other files don't count.
final class FolderWatch {
    private var stream: FSEventStreamRef?
    private let root: String
    private let changed: () -> Void

    init?(path: String, changed: @escaping () -> Void) {
        root = URL(fileURLWithPath: path).standardizedFileURL.path
        self.changed = changed
        var context = FSEventStreamContext(version: 0, info: nil, retain: nil, release: nil, copyDescription: nil)
        context.info = Unmanaged.passUnretained(self).toOpaque()
        let callback: FSEventStreamCallback = { _, info, count, paths, flags, _ in
            guard let info, let list = Unmanaged<CFArray>.fromOpaque(paths).takeUnretainedValue() as? [String] else { return }
            let me = Unmanaged<FolderWatch>.fromOpaque(info).takeUnretainedValue()
            if (0..<min(count, list.count)).contains(where: { me.counts(list[$0], flags[$0]) }) { me.changed() }
        }
        let options = FSEventStreamCreateFlags(kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagUseCFTypes)
        guard let s = FSEventStreamCreate(nil, callback, &context, [root] as CFArray,
                                          FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.5, options) else { return nil }
        stream = s
        FSEventStreamSetDispatchQueue(s, .main)
        guard FSEventStreamStart(s) else { stop(); return nil }
    }

    private func counts(_ path: String, _ flag: FSEventStreamEventFlags) -> Bool {
        let url = URL(fileURLWithPath: path)
        if url.lastPathComponent.hasPrefix(".") { return false }              // hidden files, "._" copies, temporary saves
        if flag & FSEventStreamEventFlags(kFSEventStreamEventFlagItemIsDir) != 0 {
            return url.standardizedFileURL.path != root                       // a folder of clips moved in or out
        }
        return Folder.videoTypes.contains(url.pathExtension.lowercased())
    }

    func stop() {
        guard let s = stream else { return }
        FSEventStreamStop(s); FSEventStreamInvalidate(s); FSEventStreamRelease(s)
        stream = nil
    }
    deinit { stop() }
}

/// Length and recording time from a QuickTime/MP4 file's movie header (mvhd), without opening the video.
enum MovInfo {
    /// The movie header counts seconds from 1904; the Unix clock from 1970.
    static let since1904: UInt64 = 2_082_844_800

    static func read(_ url: URL) -> (dur: Double, rec: String?)? {
        guard let fh = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? fh.close() }
        guard let size = try? fh.seekToEnd() else { return nil }
        func bytes(_ at: UInt64, _ n: Int) -> [UInt8] {
            guard (try? fh.seek(toOffset: at)) != nil, let d = try? fh.read(upToCount: n) else { return [] }
            return [UInt8](d)
        }
        func u32(_ b: [UInt8], _ o: Int) -> UInt64 { UInt64(b[o]) << 24 | UInt64(b[o + 1]) << 16 | UInt64(b[o + 2]) << 8 | UInt64(b[o + 3]) }
        func u64(_ b: [UInt8], _ o: Int) -> UInt64 { u32(b, o) << 32 | u32(b, o + 4) }
        func kind(_ b: [UInt8], _ o: Int) -> String { String(bytes: b[o..<o + 4], encoding: .isoLatin1) ?? "" }

        var off: UInt64 = 0
        for _ in 0..<64 {
            guard off + 8 <= size else { break }
            let h = bytes(off, 16)
            if h.count < 8 { break }
            var box = u32(h, 0), head: UInt64 = 8
            if box == 1 && h.count >= 16 { box = u64(h, 8); head = 16 } else if box == 0 { box = size - off }
            if box < 8 { break }
            if kind(h, 4) == "moov" {
                let m = bytes(off + head, Int(min(box - head, 1 << 16)))
                var p = 0
                while p + 8 <= m.count {
                    let s = Int(u32(m, p))
                    if kind(m, p + 4) == "mvhd" && p + 40 <= m.count {
                        let v1 = m[p + 8] == 1
                        let created = v1 ? u64(m, p + 12) : u32(m, p + 12)
                        let scale = v1 ? u32(m, p + 28) : u32(m, p + 20)
                        let length = v1 ? u64(m, p + 32) : u32(m, p + 24)
                        let rec = created > since1904 ? Folder.iso(Date(timeIntervalSince1970: TimeInterval(created - since1904))) : nil
                        return (scale > 0 ? Double(length) / Double(scale) : 0, rec)
                    }
                    if s < 8 { break }
                    p += s
                }
                return nil
            }
            off += box
        }
        return nil
    }
}
