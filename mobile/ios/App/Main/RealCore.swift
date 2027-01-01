import FnqKit
import Foundation

/// The core of fnq behind the names that the screens know. `Core`, `newKey`, `copies` and `takeCopy` without `FnqKit`
/// are those of FnqCore.swift, which `mobile/core/build-ios.sh` makes.
struct RealMaker: CoreMaker {
    var version: String { FnQ.version() }
    func newKey() throws -> Data { FnQ.newKey() }
    func open(dir: URL, key: Data) throws -> any FnqKit.Core { try told { try Core.open(dir: dir.path, key: key) } }
    func copies(dir: URL) throws -> [FnqKit.Copy] {
        try told { try FnQ.copies(dir: dir.path) }.map { FnqKit.Copy(name: $0.name, made: Date(timeIntervalSince1970: Double($0.made) / 1000), source: $0.source) }
    }
    func takeCopy(snapshot: URL, parts: URL, code: String, into: URL) throws -> FnqKit.Taken {
        let taken = try told { try FnQ.takeCopy(snapshot: snapshot.path, parts: parts.path, code: code, into: into.path) }
        return FnqKit.Taken(key: taken.key, summary: taken.summary)
    }
}
/// The screens know one kind of failure, that of `FnqKit`.
private func told<T>(_ work: () throws -> T) throws -> T {
    do { return try work() } catch let Failure.Failed(code, reason) { throw FnqKit.Failure(code, reason) }
}
extension Core: FnqKit.Core {
    public func ask(_ request: String) -> String { ask(request: request) }
    public func pair(_ code: String, as name: String) throws -> FnqKit.Exchanged { FnqKit.Exchanged(try told { try pair(code: code, name: name) }) }
    public func exchange(with computer: String) throws -> FnqKit.Exchanged { FnqKit.Exchanged(try told { try exchange(computer: computer) }) }
    public func breakOff() { stopExchange() }
    public func paired() throws -> [FnqKit.Computer] { try told { try computers() }.map { FnqKit.Computer(id: $0.id, name: $0.name, seen: $0.seen) } }
    public func forget(computer: String) throws { try told { try forgetComputer(computer: computer) } }
    public func undo() throws -> FnqKit.Exchanged { FnqKit.Exchanged(try told { try undoExchange() }) }
}
private extension FnqKit.Exchanged {
    init(_ e: FnQ.Exchanged) {
        self.init(computer: e.computer, name: e.name)
        (added, changed, removed) = (Int(e.added), Int(e.changed), Int(e.removed))
        (keptBoth, leftAlone, missingFiles) = (Int(e.keptBoth), Int(e.leftAlone), Int(e.missingFiles))
    }
}
