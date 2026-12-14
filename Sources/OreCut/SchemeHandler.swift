import Foundation
import WebKit

/// Serves the page and the clips at orecut://app/…, one origin, so the page can draw video frames into thumbnails.
/// - orecut://app/index.html (and the page's other files) from the app's web folder
///   (or from $ORECUT_WEB while working on the page);
/// - orecut://app/media?p=/path/to/clip.mov: a clip, in pieces, as the player asks for them (byte ranges).
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "orecut"
    /// The most of a clip sent in one answer; the player asks again for the rest.
    static let chunk: UInt64 = 8 << 20

    private let webRoot: URL
    private var live = Set<ObjectIdentifier>()   // tasks still wanted (main thread only)

    override init() {
        if let dev = ProcessInfo.processInfo.environment["ORECUT_WEB"], !dev.isEmpty {
            webRoot = URL(fileURLWithPath: dev, isDirectory: true)
        } else {
            webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        }
        super.init()
    }

    enum Answer { case ok(HTTPURLResponse, Data), fail(Int) }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let id = ObjectIdentifier(task as AnyObject)
        live.insert(id)
        let request = task.request, root = webRoot
        let box = UncheckedBox(task)
        DispatchQueue.global(qos: .userInitiated).async {
            let answer = request.url.map { $0.path == "/media" ? Self.media($0, range: request.value(forHTTPHeaderField: "Range")) : Self.file($0, root: root) } ?? .fail(400)
            let out = UncheckedBox(answer)
            DispatchQueue.main.async {
                guard self.live.remove(id) != nil else { return }   // the page stopped wanting it
                let task = box.value
                switch out.value {
                case .ok(let response, let data):
                    task.didReceive(response)
                    task.didReceive(data)
                    task.didFinish()
                case .fail(let status):
                    task.didFailWithError(NSError(domain: NSURLErrorDomain, code: status == 404 ? NSURLErrorFileDoesNotExist : NSURLErrorBadURL))
                }
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        live.remove(ObjectIdentifier(task as AnyObject))
    }

    private static func response(_ url: URL, _ status: Int, _ headers: [String: String]) -> HTTPURLResponse {
        HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
    }

    private static let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
                                "svg": "image/svg+xml", "png": "image/png", "json": "application/json", "txt": "text/plain; charset=utf-8",
                                "mov": "video/quicktime", "mp4": "video/mp4", "m4v": "video/x-m4v"]

    /// One of the page's own files; nothing outside the web folder.
    static func file(_ url: URL, root: URL) -> Answer {
        let rel = url.path == "/" || url.path.isEmpty ? "index.html" : String(url.path.dropFirst())
        let target = root.appendingPathComponent(rel).standardizedFileURL
        guard target.path.hasPrefix(root.standardizedFileURL.path + "/"), let data = try? Data(contentsOf: target) else { return .fail(404) }
        return .ok(response(url, 200, ["Content-Type": types[target.pathExtension.lowercased()] ?? "application/octet-stream",
                                       "Content-Length": "\(data.count)", "Cache-Control": "no-store"]), data)
    }

    /// A piece of a clip: the byte range the player asks for, at most `chunk` bytes of it.
    static func media(_ url: URL, range: String?) -> Answer {
        guard let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "p" })?.value,
              Folder.videoTypes.contains((path as NSString).pathExtension.lowercased()),
              let fh = FileHandle(forReadingAtPath: path) else { return .fail(404) }
        defer { try? fh.close() }
        guard let total = try? fh.seekToEnd(), total > 0 else { return .fail(404) }
        var start: UInt64 = 0, end = total - 1
        if let r = range?.lowercased(), r.hasPrefix("bytes=") {
            let spec = r.dropFirst(6).split(separator: ",").first.map(String.init) ?? ""
            let ends = spec.split(separator: "-", omittingEmptySubsequences: false).map { UInt64($0.trimmingCharacters(in: .whitespaces)) }
            if ends.count == 2 {
                switch (ends[0], ends[1]) {
                case let (a?, b?): start = a; end = min(b, total - 1)
                case let (a?, nil): start = a
                case let (nil, n?): start = total - min(n, total)
                default: break
                }
            }
        }
        guard start < total, start <= end else {
            return .ok(response(url, 416, ["Content-Range": "bytes */\(total)"]), Data())
        }
        end = min(end, start + chunk - 1)
        guard (try? fh.seek(toOffset: start)) != nil, let data = try? fh.read(upToCount: Int(end - start + 1)) else { return .fail(404) }
        end = start + UInt64(data.count) - 1
        let whole = start == 0 && end == total - 1
        var headers = ["Content-Type": types[(path as NSString).pathExtension.lowercased()] ?? "video/mp4",
                       "Content-Length": "\(data.count)", "Accept-Ranges": "bytes"]
        if !whole { headers["Content-Range"] = "bytes \(start)-\(end)/\(total)" }
        return .ok(response(url, whole ? 200 : 206, headers), data)
    }
}
