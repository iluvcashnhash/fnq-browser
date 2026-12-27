import FnqKit
import Foundation
import Observation
import WebKit

/// Files that a page gives. They lie in a folder that the app Files shows too.
@MainActor @Observable public final class Downloads: NSObject, WKDownloadDelegate {
    struct Loading: Identifiable { let id: ObjectIdentifier; let name: String; let isPrivate: Bool }
    struct File: Identifiable, Equatable { let url: URL; let bytes: Int; let when: Date; var id: URL { url } }
    private(set) var loading: [Loading] = []
    private(set) var files: [File] = []
    @ObservationIgnored let dir: URL
    @ObservationIgnored var told: (String, String) -> Void = { _, _ in }
    @ObservationIgnored private var running: [ObjectIdentifier: (WKDownload, URL?, isPrivate: Bool)] = [:]

    init(_ dir: URL) { self.dir = dir; super.init(); read() }

    func take(_ download: WKDownload, isPrivate: Bool) {
        running[ObjectIdentifier(download)] = (download, nil, isPrivate)
        download.delegate = self
    }
    /// A file that fnq's own page has made.
    func keep(_ data: Data, name: String) {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = Self.place(for: name, in: dir) { FileManager.default.fileExists(atPath: $0.path) }
        do { try data.write(to: url); told("downloadDone", url.lastPathComponent) } catch { told("downloadFailed", url.lastPathComponent) }
        read()
    }
    /// Stops what private tabs were still loading.
    func forgetPrivate() { for (id, (download, _, isPrivate)) in running where isPrivate { download.cancel { _ in }; drop(id) } }
    func read() {
        let keys: [URLResourceKey] = [.fileSizeKey, .contentModificationDateKey]
        let running = Set(running.values.compactMap { $0.1?.lastPathComponent })
        files = ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys, options: .skipsHiddenFiles)) ?? [])
            .filter { !running.contains($0.lastPathComponent) }
            .compactMap { url in (try? url.resourceValues(forKeys: Set(keys))).map { File(url: url, bytes: $0.fileSize ?? 0, when: $0.contentModificationDate ?? .distantPast) } }
            .sorted { $0.when > $1.when }
    }
    func remove(_ file: File) { try? FileManager.default.removeItem(at: file.url); read() }

    /// A name that a site suggests is a name and never a way to another place, and it replaces no other file.
    static func place(for name: String, in dir: URL, taken: (URL) -> Bool) -> URL {
        var clean = String(name.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) && !"/\\:\u{202E}\u{202D}\u{2066}\u{2067}\u{2068}".unicodeScalars.contains($0) }.map(Character.init))
        while clean.hasPrefix(".") { clean.removeFirst() }
        if clean.isEmpty { clean = "file" }
        let end = (clean as NSString).pathExtension.prefix(20), stem = String((clean as NSString).deletingPathExtension.prefix(100))
        for n in 1... {
            let url = dir.appending(path: stem + (n > 1 ? " \(n)" : "") + (end.isEmpty ? "" : ".\(end)"))
            if !taken(url) { return url }
        }
        fatalError()
    }

    public func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename name: String) async -> URL? {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = Self.place(for: name, in: dir) { url in FileManager.default.fileExists(atPath: url.path) || running.values.contains { $0.1 == url } }
        let id = ObjectIdentifier(download)
        let isPrivate = running[id]?.isPrivate ?? false
        running[id] = (download, url, isPrivate)
        loading.append(Loading(id: id, name: url.lastPathComponent, isPrivate: isPrivate))
        told("downloadStarted", url.lastPathComponent)
        return url
    }
    private func drop(_ id: ObjectIdentifier) { running[id] = nil; loading.removeAll { $0.id == id }; read() }
    public func downloadDidFinish(_ download: WKDownload) {
        let url = running[ObjectIdentifier(download)]?.1
        drop(ObjectIdentifier(download))
        if let url { told("downloadDone", url.lastPathComponent) }
    }
    public func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let url = running[ObjectIdentifier(download)]?.1
        if let url { try? FileManager.default.removeItem(at: url) }
        drop(ObjectIdentifier(download))
        if (error as NSError).code != NSURLErrorCancelled { told("downloadFailed", url?.lastPathComponent ?? "") }
    }
}
