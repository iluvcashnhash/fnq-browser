import Foundation

/// Where the keys lie: the Keychain, or a list in a test.
public protocol Keys: Sendable {
    /// `nil` only if there surely is none. A Keychain that does not answer is an error.
    func read(_ name: String) throws -> Data?
    func write(_ name: String, _ key: Data) throws
    func remove(_ name: String)
}

/// Finds the data and its key. Every state of the data has a folder and a key of the same name, and the file `now` names the
/// one in use. So taking over a backup never writes over what is there: it becomes a new folder, and only then the name changes.
public struct Opening: Sendable {
    public let root: URL
    private let maker: CoreMaker
    private let keys: Keys
    public init(root: URL, maker: CoreMaker, keys: Keys) { (self.root, self.maker, self.keys) = (root, maker, keys) }

    private var mark: URL { root.appending(path: "now") }
    private var name: String {
        get throws {
            guard FileManager.default.fileExists(atPath: mark.path) else { return "main" }
            let name = try String(contentsOf: mark, encoding: .utf8)
            guard name.wholeMatch(of: /[0-9A-Za-z-]{1,64}/) != nil else { throw Failure("storage", "a strange name") }
            return name
        }
    }

    public struct Opened: Sendable { public let core: Core; public let dir: URL; public let key: Data }

    public func open() throws -> Opened {
        let name = try name
        let dir = root.appending(path: name)
        if let key = try keys.read(name) {
            try make(dir)
            return Opened(core: try maker.open(dir: dir, key: key), dir: dir, key: key)
        }
        // Data without a key stays as it is. A new key would only make it look empty.
        guard !holdsData(dir) else { throw Failure("key_missing") }
        let key = try maker.newKey()
        try make(dir)
        try keys.write(name, key)
        return Opened(core: try maker.open(dir: dir, key: key), dir: dir, key: key)
    }

    /// Takes over a backup and opens it. If anything goes wrong, the data in use stays in use.
    public func take(snapshot: URL, parts: URL, code: String) throws -> (Opened, summary: String) {
        let old = try name
        let new = UUID().uuidString
        let dir = root.appending(path: new)
        try make(dir)
        do {
            let taken = try maker.takeCopy(snapshot: snapshot, parts: parts, code: code, into: dir)
            let core = try maker.open(dir: dir, key: taken.key)
            try keys.write(new, taken.key)
            try Data(new.utf8).write(to: mark, options: .atomic)
            // What was there before is kept once. What was kept before that goes.
            for other in try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) where ![old, new, mark.lastPathComponent].contains(other.lastPathComponent) {
                try? FileManager.default.removeItem(at: other)
                keys.remove(other.lastPathComponent)
            }
            return (Opened(core: core, dir: dir, key: taken.key), taken.summary)
        } catch {
            try? FileManager.default.removeItem(at: dir)
            keys.remove(new)
            throw error
        }
    }

    private func holdsData(_ dir: URL) -> Bool { !((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).isEmpty }
    /// Out of the phone's own backup, and shut while the phone is locked.
    private func make(_ dir: URL) throws {
        #if os(iOS)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.completeUnlessOpen])
        #else
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        #endif
        try Self.keepOut(root)
    }
    public static func keepOut(_ dir: URL) throws {
        var (dir, values) = (dir, URLResourceValues())
        values.isExcludedFromBackup = true
        try dir.setResourceValues(values)
    }
}
