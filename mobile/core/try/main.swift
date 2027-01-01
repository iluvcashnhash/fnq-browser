// Tries the finished core the way the app uses it.
import Foundation

func check(_ good: Bool, _ what: String) {
    if !good { print("FAILED: \(what)"); exit(1) }
    print("ok: \(what)")
}

func code(_ work: () throws -> Void) -> String? {
    do { try work(); return nil } catch let Failure.Failed(code, _) { return code } catch { return "\(error)" }
}

func object(_ text: String) -> [String: Any] {
    (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] ?? [:]
}

let dir = FileManager.default.temporaryDirectory.appendingPathComponent("fnq-\(UUID().uuidString)")
let data = dir.appendingPathComponent("data").path
let key = newKey()
check(key.count == 32 && !version().isEmpty, "a key and a version")

do {
    let core = try Core.open(dir: data, key: key)
    check(try core.computers().isEmpty, "no computer is paired")
    check(code { _ = try core.pair(code: "https://example.com/", name: "Phone") } == "meet_bad_code", "a code of something else is refused")
    check(code { _ = try core.exchange(computer: "none") } == "not_found", "an unknown computer is told by its code")
    let made = object(core.ask(request: #"{"op":"folder_create","name":"Диплом","parent":null}"#))
    check((made["ok"] as? [String: Any])?["name"] as? String == "Диплом", "a folder is made")
    let error = object(core.ask(request: #"{"op":"export"}"#))["error"] as? [String: Any]
    check(error?["code"] as? String == "only_computer", "what only a computer can do")
    // Swift must let a core go from one task to another.
    let answer = await Task.detached { core.ask(request: #"{"op":"folder_list"}"#) }.value
    check(answer.contains("Диплом"), "asked from another task")
}
check(code { _ = try Core.open(dir: data, key: newKey()) } == "decrypt", "a wrong key is told by its code")
check(code { _ = try Core.open(dir: data, key: Data()) } == "key_missing", "a lost key is told by its code")
check(try Core.open(dir: data, key: key).ask(request: #"{"op":"folder_list"}"#).contains("Диплом"), "the data is there again")

let backups = dir.appendingPathComponent("backups")
try FileManager.default.createDirectory(at: backups, withIntermediateDirectories: true)
let name = "fnq 2026-01-02 03-04-05 ab12.fnqbackup"
try Data("not one".utf8).write(to: backups.appendingPathComponent(name))
let found = try copies(dir: backups.path)
check(found.map(\.name) == [name] && found[0].source == "ab12" && found[0].made == 1_767_323_045_000, "a backup is found")
check(code { _ = try takeCopy(snapshot: backups.appendingPathComponent(name).path, parts: backups.path, code: "x", into: dir.appendingPathComponent("new").path) } != nil, "a broken backup is refused")
try FileManager.default.removeItem(at: dir)
print("ALL FINE")
