@testable import FnqKit
import Foundation

final class Shelf: Keys, @unchecked Sendable {
    var all: [String: Data] = [:]
    var silent = false
    func read(_ name: String) throws -> Data? { if silent { throw Failure("keychain") }; return all[name] }
    func write(_ name: String, _ key: Data) throws { all[name] = key }
    func remove(_ name: String) { all[name] = nil }
}
/// Answers what a test wants.
final class Says: Core, @unchecked Sendable {
    let answer: @Sendable (String) -> String
    init(_ answer: @escaping @Sendable (String) -> String) { self.answer = answer }
    func ask(_ request: String) -> String { answer(request) }
}

@MainActor func kitChecks() async {
    await Checks.check("address: a page or a search") {
        let page = { (text: String) in Address.read(text)?.absoluteString }
        same(page("  "), nil)
        same(page("example.com"), "https://example.com")
        same(page("example.com/a?b=c#d"), "https://example.com/a?b=c#d")
        same(page("HTTP://example.com"), "HTTP://example.com")
        same(page("example.com:8080/x"), "https://example.com:8080/x")
        same(page("192.168.1.1/admin"), "http://192.168.1.1/admin")
        same(page("localhost:8000"), "http://localhost:8000")
        same(page("mac.local"), "http://mac.local")
        for text in ["погода завтра", "3.14", "1.2.3", "what is example.com", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "fnq-page://app/board.html",
                     "paypal.com@evil.example", "a..b", ".com", "example.c", "http://", "x.com:99999"] {
            yes(page(text)?.hasPrefix("https://www.google.com/search?q=") == true)
        }
        same(page("a+b & c=ё"), "https://www.google.com/search?q=a%2Bb+%26+c%3D%D1%91")
        yes(page("пример.рф/путь")?.hasPrefix("https://xn--e1afmkfd.xn--p1ai/") == true)
    }
    await Checks.check("address: what stands in the bar cannot deceive") {
        same(Address.shown(URL(string: "https://www.example.com/path")), "example.com")
        same(Address.shown(URL(string: "https://xn--e1afmkfd.xn--p1ai/")), "пример.рф")
        same(Address.shown(URL(string: "https://xn--pple-43d.com/")), "xn--pple-43d.com") // аpple.com with a Russian а
        same(Address.shown(URL(string: "https://user:pass@example.com/")), "example.com")
        same(Address.shown(nil), "")
    }
    await Checks.check("tabs: by folder, next to the one they came from") {
        var tabs = Tabs()
        let a = tabs.open("https://a.example", folder: "f")
        let b = tabs.open("https://b.example", folder: "f")
        let c = tabs.open("https://c.example", from: a.id)
        same(tabs.of("f").map(\.id), [a.id, c.id, b.id])
        same(tabs.now?.id, c.id)
        let d = tabs.open("https://d.example", from: a.id, behind: true)
        same(tabs.now?.id, c.id)
        tabs.select(b.id, at: .now + 5)
        same(tabs.latest(of: "f")?.id, b.id)
        tabs.move(d.id, to: nil)
        same(tabs.of(nil).map(\.id), [d.id])
        tabs.close([b.id])
        same(tabs.now, nil)
        tabs.forget(folder: "f")
        same(tabs.of(nil).count, 3)
    }
    await Checks.check("tabs: private ones leave nothing") {
        var tabs = Tabs()
        tabs.open("https://open.example", folder: "f")
        let p = tabs.open("https://secret.example", folder: "f", isPrivate: true)
        same(p.folder, nil)
        let q = tabs.open("https://secret.example/2", folder: "f", from: p.id)
        yes(q.isPrivate)
        tabs.move(q.id, to: "f")
        same(tabs.of("f").count, 1)
        yes(!String(decoding: try JSONEncoder().encode(tabs.kept), as: UTF8.self).contains("secret"))
        yes(!String(decoding: try JSONEncoder().encode(tabs.kept), as: UTF8.self).contains(q.id))
        yes(!tabs.close([p.id]))
        yes(tabs.close([q.id])) // only the last one says that everything may go
        yes(!tabs.close([q.id]))
    }
    await Checks.check("trail: back") {
        var trail = Trail()
        trail.go(.folder("f")); trail.go(.page("1")); trail.go(.page("1"))
        same(trail.places, [.home, .folder("f"), .page("1")])
        trail.go(.folder("f"))
        same(trail.places, [.home, .folder("f")])
        trail.go(.page("2")); trail.go(.board(nil)); trail.go(.page("3"))
        trail.drop { $0 == .page("3") || $0 == .board(nil) }
        same(trail.now, .page("2"))
        trail.go(.home)
        yes(!trail.canGoBack)
        trail.back()
        same(trail.now, .home)
    }
    await Checks.check("words: both languages say the same things") {
        let (ru, en) = (Words("ru-RU"), Words("en"))
        same(Set(ru.ownKeys.keys).symmetricDifference(en.ownKeys.keys), [])
        for (key, forms) in ru.ownKeys { same("\(key) \(forms)", "\(key) \(forms == 1 ? 1 : 3)"); same(en.ownKeys[key] == 1, forms == 1) }
        same([1, 2, 5, 11, 12, 21, 22, 111, 0].map { ru.count("tabs", $0) }, ["1 вкладка", "2 вкладки", "5 вкладок", "11 вкладок", "12 вкладок", "21 вкладка", "22 вкладки", "111 вкладок", "0 вкладок"])
        same(en.count("tabs", 1), "1 tab"); same(en.count("tabs", 0), "0 tabs")
        same(ru("newFolder"), "Новая папка") // from the computer
        same(ru("savedIn", "Космос"), "Сохранено в «Космос»")
        same(Words("de").language, "en")
    }
    // The same questions to both, so that the stand-in cannot tell stories. FNQ_TALK is the example `talk` of crates/fnq-phone.
    for (name, make) in [("the stand-in", { _ in StandIn() }), ("the real core", Talk.maker)] as [(String, ((URL) throws -> Core)?)] {
        guard let make else { print("--    requests: \(name) is not here (FNQ_TALK)"); continue }
        await Checks.check("requests: \(name)") { try await inFolder { dir in try await requests(Fnq(make(dir))) } }
    }
    await Checks.check("requests: errors keep their code, strange answers never crash") {
        let codes = ["not_found", "conflict", "invalid", "decrypt", "storage", "newer", "not_here", "no_such_code_yet"]
        for code in codes { await fails(code) { _ = try await Fnq(Says { _ in #"{"error":{"code":"\#(code)","message":"m"}}"# }).folders() } }
        for text in ["", "[]", "{}", #"{"ok":null}"#, #"{"ok":{"folders":7,"next":null}}"#, #"{"ok":{"folders":[],"next":0}}"#] {
            await fails("answer") { _ = try await Fnq(Says { _ in text }).folders() }
        }
        // A folder of a later version is left out, an item of an unknown kind stays as "on the computer".
        let folder = #"{"id":"a","name":"A","color":"ultraviolet","order":0,"items":[{"id":"i","title":"T","target":{"kind":"hologram","x":1}}],"look":{"avatar":{"kind":"scent"},"cover":{"kind":"velvet"}}}"#
        let folders = try await Fnq(Says { _ in #"{"ok":{"folders":[{"id":1},\#(folder)],"next":null}}"# }).folders()
        same(folders.count, 1)
        same(folders[0].color, .grey)
        same(folders[0].items[0].target, .computer("hologram"))
        same(folders[0].look?.avatar, .other)
    }
    await Checks.check("tasks: lines of a card") {
        let body = "Notes\n- [ ] Read chapter 3\n- [x] Done\n* [ ] Later 📅 2099-01-01\n- [ ] Old 📅 2020-01-01"
        let tasks = Todo.all(in: body)
        same(tasks.map(\.text), ["Read chapter 3", "Done", "Later", "Old"])
        same(Todo.open(tasks, today: "2026-12-27").map(\.text), ["Read chapter 3", "Old"])
        let names = (board: "Home", tasks: "Tasks")
        let fnq = Fnq(StandIn())
        _ = try await fnq.tasks(names: names)
        let card = try await fnq.cards(on: "home")[0]
        _ = try await fnq.save(card, title: "Tasks", body: body)
        let read = try await fnq.tasks(names: names)[0]
        // Somebody adds a line above in the meantime.
        let again = try await fnq.cards(on: "home")[0]
        _ = try await fnq.save(again, title: "Tasks", body: "- [ ] New\n" + body)
        try await fnq.tick(read, names: names)
        same(try await fnq.cards(on: "home")[0].body, "- [ ] New\n" + body.replacingOccurrences(of: "[ ] Read", with: "[x] Read"))
        await fails("not_found") { try await fnq.tick(read, names: names) }
    }
    await Checks.check("sealed files: nobody reads or changes them") {
        try await inFolder { dir in
            let key = Data(repeating: 1, count: 32)
            let file = Sealed<[String]>("tabs", in: dir, key: key)
            same(try file.load(), nil)
            try file.save(["https://secret.example"])
            same(try file.load(), ["https://secret.example"])
            let bytes = try Data(contentsOf: file.file)
            yes(bytes.range(of: Data("secret".utf8)) == nil)
            await fails("decrypt") { _ = try Sealed<[String]>("tabs", in: dir, key: Data(repeating: 2, count: 32)).load() }
            try bytes.write(to: dir.appending(path: "history.sealed"))
            await fails("decrypt") { _ = try Sealed<[String]>("history", in: dir, key: key).load() } // one file in place of another
            var changed = bytes; changed[changed.count / 2] ^= 1
            for bad in [changed, bytes.dropLast(), Data()] { try Data(bad).write(to: file.file); await fails("decrypt") { _ = try file.load() } }
        }
    }
    await Checks.check("history: finds, forgets, takes only pages") {
        var late = History()
        late.add("https://a.example/", title: "")
        late.add("https://b.example/", title: "B")
        late.name("https://b.example/", "Better") // the title of a page often comes after the page
        late.name("https://a.example/", "Of another page")
        same(late.visits.map(\.title), ["", "Better"])
        var h = History()
        let start = Date(timeIntervalSince1970: 0)
        h.add("https://a.example/", title: "", at: start); h.add("https://a.example/", title: "Alpha", at: start)
        h.add("about:blank", title: "x"); h.add("fnq-page://app/board.html", title: "x"); h.add("file:///x", title: "x")
        h.add("https://b.example/", title: "Beta", at: start + 100); h.add("https://a.example/", title: "Alpha", at: start + 200)
        same(h.visits.count, 3)
        same(h.find("").map(\.title), ["Alpha", "Beta"])
        same(h.find("BET b.ex").map(\.title), ["Beta"])
        h.clear(since: start + 150)
        same(h.visits.count, 2)
        for n in 0..<20_100 { h.add("https://x.example/\(n)", title: "") }
        same(h.visits.count, 20_000)
        same(Set(h.visits.map(\.id)).count, 20_000)
    }
    await Checks.check("opening: data without its key is left alone") {
        try await inFolder { dir in
            let shelf = Shelf()
            let opening = Opening(root: dir.appending(path: "fnq"), maker: StandInMaker(), keys: shelf)
            let first = try opening.open()
            same(first.key.count, 32)
            same(try opening.open().key, first.key)
            yes(try opening.root.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
            let bytes = try Data(contentsOf: first.dir.appending(path: "data.fnq"))
            shelf.all = [:]
            await fails("key_missing") { _ = try opening.open() }
            shelf.silent = true
            await fails("keychain") { _ = try opening.open() }
            shelf.silent = false
            yes(shelf.all.isEmpty) // no new key was made
            shelf.all["main"] = Data(repeating: 9, count: 32)
            await fails("decrypt") { _ = try opening.open() }
            same(try Data(contentsOf: first.dir.appending(path: "data.fnq")), bytes)
        }
    }
    await Checks.check("opening: a backup takes the place only when it opens") {
        try await inFolder { dir in
            let shelf = Shelf()
            let opening = Opening(root: dir.appending(path: "fnq"), maker: StandInMaker(), keys: shelf)
            let first = try opening.open()
            await fails("wrong_code") { _ = try opening.take(snapshot: dir, parts: dir, code: "no") }
            same(try opening.open().key, first.key)
            same(shelf.all.count, 1)
            let taken = try opening.take(snapshot: dir, parts: dir, code: "code").0
            same(try opening.open().dir.lastPathComponent, taken.dir.lastPathComponent)
            same(shelf.all["main"], first.key) // the old data is still there
            yes(FileManager.default.fileExists(atPath: first.dir.appending(path: "data.fnq").path))
            _ = try opening.take(snapshot: dir, parts: dir, code: "code")
            same(shelf.all.count, 2)
            yes(!FileManager.default.fileExists(atPath: first.dir.path))
            // A name that leads elsewhere is refused.
            try Data("../elsewhere".utf8).write(to: opening.root.appending(path: "now"))
            await fails("storage") { _ = try opening.open() }
        }
    }
    await Checks.check("door: what other apps give comes in once, and broken gifts do no harm") {
        try await inFolder { dir in
            let key = Data(repeating: 3, count: 32)
            let (app, other) = (try Door(dir: dir, key: key), try Door(dir: dir, key: key))
            try app.tell([.init(id: "f", name: "Secret folder", sign: "🔭", depth: 0)])
            same(other.rooms().map(\.name), ["Secret folder"])
            same(try Door(dir: dir, key: Data(repeating: 4, count: 32)).rooms(), [])
            let gift = Door.Gift(folder: "f", title: "T", url: "https://a.example/", text: "")
            try other.put(gift)
            try Data("junk".utf8).write(to: dir.appending(path: "gift-1.sealed"))
            await fails("too_large") { try other.put(.init(folder: nil, title: "", url: "", text: String(repeating: "x", count: 1 << 20))) }
            for file in try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) { yes(try Data(contentsOf: file).range(of: Data("a.example".utf8)) == nil) }
            var got: [Door.Gift] = []
            await app.fetch { _ in throw Failure("storage") } // it stays until it has found its place
            await app.fetch { got.append($0) }
            await app.fetch { got.append($0) }
            same(got, [gift])
            same(try FileManager.default.contentsOfDirectory(atPath: dir.path), ["folders.sealed"])
        }
    }
    await Checks.check("sky: the real one") {
        let stars = try Stars()
        yes(stars.stars.count > 1000)
        // Over 45° north Vega stands almost in the zenith once a day, and the southern cross never rises.
        let day = Date(timeIntervalSince1970: 1_766_800_000)
        let zone = TimeZone(secondsFromGMT: 0)!
        var highest = 0.0
        for minute in stride(from: 0, to: 1440, by: 4) {
            let view = Stars.View(day + Double(minute) * 60, zone: zone, width: 390, height: 844)
            highest = max(highest, (view.up * Stars.way(279.235, 38.784)).sum())
            same(view(Stars.way(186.65, -63.099)), nil)
        }
        yes(highest > 0.99)
        // Greenwich, 2000-01-01 12:00 UT: the sidereal time is 18.697 hours.
        let noon = Stars.View(Date(timeIntervalSince1970: 946_728_000), zone: zone, width: 100, height: 100)
        yes(abs((noon.south * Stars.way(18.697 * 15, -45)).sum() - 1) < 0.001)
    }
}

/// The real core as another program, one request in a line.
final class Talk: Core, @unchecked Sendable {
    static var maker: ((URL) throws -> Core)? { ProcessInfo.processInfo.environment["FNQ_TALK"].map { path in { try Talk(path, $0) } } }
    private let process = Process(), to = Pipe(), from = Pipe()
    private var rest = Data()
    init(_ path: String, _ dir: URL) throws {
        process.executableURL = URL(filePath: path)
        process.arguments = [dir.appending(path: "core").path]
        (process.standardInput, process.standardOutput) = (to, from)
        try process.run()
    }
    deinit { process.terminate() }
    func ask(_ request: String) -> String {
        to.fileHandleForWriting.write(Data((request + "\n").utf8))
        while true {
            if let end = rest.firstIndex(of: 10) { defer { rest = Data(rest[(end + 1)...]) }; return String(decoding: rest[..<end], as: UTF8.self) }
            let more = from.fileHandleForReading.availableData
            if more.isEmpty { return "" }
            rest += more
        }
    }
}

@MainActor private func requests(_ fnq: Fnq) async throws {
    for n in 1...7 { _ = try await fnq.addFolder("Folder \(n)", in: nil) }
    let folders = try await fnq.folders()
    same(folders.map(\.name), (1...7).map { "Folder \($0)" }) // more than one page
    let inside = try await fnq.addFolder("Inside", in: folders[0].id)
    same(inside.parent, folders[0].id)
    try await fnq.addSite(Site(title: "A", url: "https://a.example/"), to: inside.id)
    try await fnq.addWindow("W", [Site(title: "B", url: "https://b.example/")], to: inside.id)
    try await fnq.addBookmark(Site(title: "C", url: "https://c.example/"), to: inside.id)
    let now = try await fnq.folders().last!
    same(now.items.map(\.target), [.site("https://a.example/"), .window([Site(title: "B", url: "https://b.example/")])])
    try await fnq.remove(item: now.items[0].id, from: inside.id)
    try await fnq.restore(item: now.items[0].id, to: inside.id)
    same(try await fnq.folders().last!.items, now.items)
    same(try await fnq.shelf(of: inside.id).count, 1)
    let board = try await fnq.addBoard("Notes", in: inside.id)
    let first = try await fnq.addCard(on: board.id, title: "One")
    let second = try await fnq.addCard(on: board.id, title: "Two", source: Source(url: "https://a.example/", title: "A", quote: "said"))
    yes(second.y >= first.y + 160)
    same(try await fnq.boards().counts[board.id], 2)
    same(second.source?.quote, "said")
    let changed = try await fnq.save(first, title: "One", body: "more")
    same(changed.body, "more")
    await fails("conflict") { _ = try await fnq.save(first, title: "One", body: "less") }
    await fails("not_found") { try await fnq.remove(folder: "nobody") }
    try await fnq.trash(card: first.id)
    same(try await fnq.cards(on: board.id).map(\.id), [second.id])
    same(try await fnq.search("said").map(\.id), [second.id])
    let picture = Data((0..<1_300_000).map { UInt8(truncatingIfNeeded: $0) })
    try await fnq.addPicture(picture, name: "p.png", mime: "image/png", on: nil)
    let art = try await fnq.cards(on: nil)[0].art
    same(try await fnq.file(art?.file ?? "", bytes: picture.count), picture)
    // A sign keeps the cover, and a color keeps the sign.
    try await fnq.setSign("📐", of: folders[1])
    try await fnq.change(folder: folders[1].id, name: "New name", color: .green)
    let changedFolder = try await fnq.folders()[1]
    same(changedFolder.look?.avatar, .emoji("📐"))
    same(changedFolder.color, .green)
    same(changedFolder.name, "New name")
    try await fnq.putAway([Site(title: "Away", url: "https://a.example/")])
    let away = try await fnq.putAway()
    same(away.map(\.title), ["Away"])
    try await fnq.forget(archived: away[0].id)
    same(try await fnq.putAway().count, 0)
    same(try await fnq.books().count, 0)
    let names = (board: "Home", tasks: "Tasks")
    _ = try await fnq.tasks(names: names)
    let card = try await fnq.cards(on: "home")[0]
    _ = try await fnq.save(card, title: card.title, body: "- [ ] Bread")
    try await fnq.tick(try await fnq.tasks(names: names)[0], names: names)
    same(try await fnq.tasks(names: names).map(\.done), [true])
    try await MadeUp.fill(fnq)
    yes(try await fnq.folders().contains { $0.name == "Космос" })
    try await fnq.remove(folder: folders[0].id)
    yes(try await !fnq.folders().contains { $0.id == folders[0].id })
}
