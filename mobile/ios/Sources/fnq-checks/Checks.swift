import Foundation
import FnqKit

/// A small frame for tests, because the command line tools bring none.
@MainActor enum Checks {
    static var failed = 0, passed = 0
    static var only: String?
    private static var broken: [String] = []

    static func check(_ name: String, _ body: @MainActor () async throws -> Void) async {
        if let only, !name.localizedCaseInsensitiveContains(only) { return }
        broken = []
        do { try await body() } catch { broken.append("threw \(error)") }
        if broken.isEmpty { passed += 1; print("ok    \(name)") } else { failed += 1; print("FAIL  \(name)"); broken.forEach { print("      \($0)") } }
    }
    static func note(_ text: String) { broken.append(text) }
    static func end() -> Never {
        Far.endAll()
        print("\(passed) passed, \(failed) failed")
        exit(failed == 0 && passed > 0 ? 0 : 1)
    }
}
@MainActor func same<T: Equatable>(_ a: T, _ b: T, _ line: Int = #line) { if a != b { Checks.note("line \(line): \(a) is not \(b)") } }
@MainActor func yes(_ a: Bool, _ line: Int = #line) { if !a { Checks.note("line \(line): not true") } }
@MainActor func fails(_ code: String, _ line: Int = #line, _ body: () async throws -> Void) async {
    do { try await body(); Checks.note("line \(line): did not fail with \(code)") } catch let e as Failure { same(e.code, code, line) } catch { Checks.note("line \(line): \(error) instead of \(code)") }
}
@MainActor func until(_ what: String, seconds: Double = 10, _ line: Int = #line, _ done: () async throws -> Bool) async throws {
    let end = Date.now + seconds
    while Date.now < end { if try await done() { return }; try await Task.sleep(for: .milliseconds(50)) }
    throw Failure("late", "line \(line): \(what)")
}
/// An empty folder that is gone afterwards.
@MainActor func inFolder(_ body: @MainActor (URL) async throws -> Void) async throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: "fnq-checks-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    try await body(dir)
}
