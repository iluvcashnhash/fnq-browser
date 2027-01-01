@preconcurrency import CryptoKit
import Foundation

/// Small files of the phone itself: open tabs, history. ChaCha20-Poly1305 with a key of its own for every name, made from the storage key.
public struct Sealed<T: Codable & Sendable>: Sendable {
    public let file: URL
    private let key: SymmetricKey
    private let name: Data

    public init(_ name: String, in dir: URL, key: Data) {
        file = dir.appending(path: "\(name).sealed")
        self.name = Data("browser.fnq.phone/\(name)".utf8)
        self.key = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: key), info: self.name, outputByteCount: 32)
    }
    /// `nil` if there is none yet. A file that cannot be opened is an error, not an empty one.
    public func load() throws -> T? {
        guard FileManager.default.fileExists(atPath: file.path) else { return nil }
        let data = try Data(contentsOf: file)
        do {
            return try JSONDecoder().decode(T.self, from: try ChaChaPoly.open(try ChaChaPoly.SealedBox(combined: data), using: key, authenticating: name))
        } catch { throw Failure("decrypt", "\(file.lastPathComponent)") }
    }
    public func save(_ value: T) throws {
        let box = try ChaChaPoly.seal(try JSONEncoder().encode(value), using: key, authenticating: name)
        var options: Data.WritingOptions = [.atomic]
        #if os(iOS)
        options.insert(.completeFileProtectionUnlessOpen)
        #endif
        try box.combined.write(to: file, options: options)
    }
    public func remove() { try? FileManager.default.removeItem(at: file) }
}

/// Between the share extension and the app. The extension has a key of its own and never the storage key, so it cannot open
/// fnq's data. What it takes in lies sealed until the app fetches it.
public struct Door: Sendable {
    public struct Gift: Codable, Equatable, Sendable {
        public var folder: String?
        public var title: String
        /// Empty for a plain text.
        public var url: String
        public var text: String
        public init(folder: String?, title: String, url: String, text: String) { (self.folder, self.title, self.url, self.text) = (folder, title, url, text) }
    }
    public struct Room: Codable, Equatable, Identifiable, Sendable {
        public let id, name, sign: String
        public let depth: Int
        public init(id: String, name: String, sign: String, depth: Int) { (self.id, self.name, self.sign, self.depth) = (id, name, sign, depth) }
    }
    static let largest = 1 << 20
    private let dir: URL
    private let key: Data
    public init(dir: URL, key: Data) throws {
        (self.dir, self.key) = (dir, key)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    private var folders: Sealed<[Room]> { Sealed("folders", in: dir, key: key) }
    /// The app tells which folders there are.
    public func tell(_ rooms: [Room]) throws { if (try? folders.load()) != rooms { try folders.save(rooms) } }
    public func rooms() -> [Room] { (try? folders.load()) ?? [] }

    public func put(_ gift: Gift) throws {
        guard gift.title.utf8.count + gift.url.utf8.count + gift.text.utf8.count < Self.largest else { throw Failure("too_large") }
        try Sealed<Gift>("gift-\(UUID().uuidString)", in: dir, key: key).save(gift)
    }
    /// Gives every gift to `take`, the oldest first, and removes it when that has worked.
    public func fetch(_ take: (Gift) async throws -> Void) async {
        let made = { (url: URL) in (try? url.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast }
        let files = ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.creationDateKey])) ?? [])
            .filter { $0.lastPathComponent.hasPrefix("gift-") }.sorted { made($0) < made($1) }
        for file in files {
            let sealed = Sealed<Gift>(file.deletingPathExtension().lastPathComponent, in: dir, key: key)
            // What does not open now will never open: it is broken or not from the extension.
            guard let gift = try? sealed.load() else { sealed.remove(); continue }
            do { try await take(gift); sealed.remove() } catch {}
        }
    }
}
