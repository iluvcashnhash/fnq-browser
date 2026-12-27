import Foundation

/// The encrypted data behind one door. A request is the JSON of `fnq_core::api::Request`, the answer is
/// `{"ok":…}` or `{"error":{"code":…,"message":…}}`. It blocks, so nothing on the screen calls it directly: see `Fnq`.
public protocol Core: AnyObject, Sendable {
    func ask(_ request: String) -> String
}

/// What makes or opens a core. The app has the real one from `crates/fnq-phone`, tests have `StandIn`.
public protocol CoreMaker: Sendable {
    var version: String { get }
    /// 32 random bytes.
    func newKey() throws -> Data
    /// `dir` holds `data.fnq` and `data.files`.
    func open(dir: URL, key: Data) throws -> Core
    /// Backups that lie in a folder.
    func copies(dir: URL) throws -> [Copy]
    /// Writes into the empty folder `into`, and checks every part.
    func takeCopy(snapshot: URL, parts: URL, code: String, into: URL) throws -> Taken
}

public struct Copy: Identifiable, Equatable, Sendable {
    public let name: String
    public let made: Date
    public let source: String
    public var id: String { name }
    public init(name: String, made: Date, source: String) { (self.name, self.made, self.source) = (name, made, source) }
}

public struct Taken: Sendable {
    public let key: Data
    public let summary: String
    public init(key: Data, summary: String) { (self.key, self.summary) = (key, summary) }
}

/// `code` is what the interface picks its words by. The message is for the log of a developer only.
public struct Failure: Error, Equatable, Codable, Sendable {
    public let code: String
    public let message: String
    public init(_ code: String, _ message: String = "") { (self.code, self.message) = (code, message) }
}
