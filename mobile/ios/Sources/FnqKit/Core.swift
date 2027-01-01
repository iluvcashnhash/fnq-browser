import Foundation

/// The encrypted data behind one door. A request is the JSON of `fnq_core::api::Request`, the answer is
/// `{"ok":…}` or `{"error":{"code":…,"message":…}}`. It blocks, so nothing on the screen calls it directly: see `Fnq`.
public protocol Core: AnyObject, Sendable {
    func ask(_ request: String) -> String

    /* The computer. Only one exchange runs at a time, and `ask` goes on meanwhile. */

    /// Reads the code of a computer and exchanges with it for the first time. `name` is what the computer will call this phone.
    func pair(_ code: String, as name: String) throws -> Exchanged
    func exchange(with computer: String) throws -> Exchanged
    /// Breaks off the exchange that runs. Nothing is half done then.
    func breakOff()
    func paired() throws -> [Computer]
    /// Ends the pair on this phone. What was exchanged stays.
    func forget(computer: String) throws
    /// Takes back on this phone what the last exchange has changed here.
    func undo() throws -> Exchanged
}

/// A computer that is paired with this phone.
public struct Computer: Codable, Identifiable, Equatable, Sendable {
    public let id, name: String
    /// When the last exchange was, in milliseconds. 0 if there was none.
    public let seen: Int64
    public init(id: String, name: String, seen: Int64) { (self.id, self.name, self.seen) = (id, name, seen) }
    public var last: Date? { seen > 0 ? Date(timeIntervalSince1970: Double(seen) / 1000) : nil }
}

/// What an exchange has done to this phone.
public struct Exchanged: Codable, Equatable, Sendable {
    public var computer, name: String
    public var added = 0, changed = 0, removed = 0
    /// Cards of which there are two now, because both sides had changed the same lines.
    public var keptBoth = 0
    /// Things that one side does not know or does not take, so they stayed as they were.
    public var leftAlone = 0
    /// Files that the computer should have had and did not.
    public var missingFiles = 0
    public init(computer: String, name: String) { (self.computer, self.name) = (computer, name) }
    public var isNothing: Bool { added + changed + removed + keptBoth == 0 }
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

/// When the app exchanges by itself: when it is opened, but not at every glance at it.
public enum Pace {
    public static let rest: TimeInterval = 5 * 60
    public static func isDue(after last: Date?, now: Date = .now, rest: TimeInterval = rest) -> Bool {
        // A time that is still to come is from a clock that was put back.
        last.map { $0 > now || now.timeIntervalSince($0) >= rest } ?? true
    }
}

/// The text in the picture on the computer's screen. It is a secret as long as it is good, so it is never kept, logged or shown.
public enum PairingCode {
    /// `nil` if a text surely is none. Whether it is a good one only the core knows.
    public static func read(_ text: String) -> String? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.hasPrefix("FNQ1.") && text.utf8.count < 4096 && !text.contains(where: \.isWhitespace) ? text : nil
    }
}
