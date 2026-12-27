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
    private func told<T>(_ work: () throws -> T) throws -> T {
        do { return try work() } catch let Failure.Failed(code, message) { throw FnqKit.Failure(code, message) }
    }
}
extension Core: FnqKit.Core { public func ask(_ request: String) -> String { ask(request: request) } }
