import Foundation
@testable import FnqApp
@testable import FnqKit

/// Cores that answer only questions.
extension Core {
    func pair(_ code: String, as name: String) throws -> Exchanged { throw Failure("meet_unreachable") }
    func exchange(with computer: String) throws -> Exchanged { throw Failure("meet_unreachable") }
    func breakOff() {}
    func paired() throws -> [Computer] { [] }
    func forget(computer: String) throws {}
    func undo() throws -> Exchanged { throw Failure("not_found") }
}

/// A real core in a program of its own, as a phone or as a computer. FNQ_DESK is the example `desk` of crates/fnq-phone.
final class Far: Core, @unchecked Sendable {
    static let program = ProcessInfo.processInfo.environment["FNQ_DESK"]
    let port: UInt16
    private let process = Process()
    private static let lock = NSLock()
    nonisolated(unsafe) private static var all: [Process] = []
    /// None of them outlives the tests.
    static func endAll() { lock.withLock { all.forEach { $0.terminate() } } }
    init(_ dir: URL) throws {
        let out = Pipe()
        process.executableURL = URL(filePath: Self.program!)
        process.arguments = [dir.path, "0"]
        process.standardOutput = out
        try process.run()
        Self.lock.withLock { [process] in Self.all.append(process) }
        var text = ""
        while !text.contains("\n") { let more = out.fileHandleForReading.availableData; if more.isEmpty { break }; text += String(decoding: more, as: UTF8.self) }
        guard let port = text.firstMatch(of: /orders on 127\.0\.0\.1:(\d+)/).flatMap({ UInt16($0.1) }) else { throw Failure("storage", "the desk does not start") }
        self.port = port
    }
    deinit { process.terminate() }
    private struct Wrong: Decodable { let error: Failure }
    private func does<T: Decodable>(_ line: String, _ type: T.Type = T.self) throws -> T {
        let answer = Data(order(line, port: port).utf8)
        if let wrong = try? JSONDecoder().decode(Wrong.self, from: answer) { throw wrong.error }
        return try JSONDecoder().decode(T.self, from: answer)
    }
    func ask(_ request: String) -> String { order(request, port: port) }
    func pair(_ code: String, as name: String) throws -> Exchanged { try does("pair \(name) \(code)") }
    func exchange(with computer: String) throws -> Exchanged { try does("exchange \(computer)") }
    func breakOff() { _ = order("break", port: port) }
    func paired() throws -> [Computer] { try does("computers") }
    func forget(computer: String) throws { let _: String? = try does("forget \(computer)") }
    func undo() throws -> Exchanged { try does("undo") }

    struct Maker: CoreMaker {
        var version: String { "far" }
        func newKey() throws -> Data { Data(repeating: 7, count: 32) }
        func open(dir: URL, key: Data) throws -> Core { try Far(dir) }
        func copies(dir: URL) throws -> [FnqKit.Copy] { [] }
        func takeCopy(snapshot: URL, parts: URL, code: String, into: URL) throws -> Taken { throw Failure("wrong_code") }
    }
}

@MainActor func exchangeChecks() async {
    let request = { (fields: [String: Any]) in String(decoding: try! JSONSerialization.data(withJSONObject: fields), as: UTF8.self) }

    await Checks.check("exchange: every code of the core's table has words in both languages") {
        let readme = try String(contentsOf: URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../../crates/fnq-phone/README.md").standardizedFileURL, encoding: .utf8)
        let table = readme.components(separatedBy: "### Errors\n").last!.components(separatedBy: "\n## ")[0]
        let codes = table.split(separator: "\n").filter { $0.hasPrefix("| `") }.flatMap { $0.split(separator: "|")[0].matches(of: /`(\w+)`/).map { String($0.1) } }
        yes(codes.count > 25 && codes.contains("meet_rules"))
        for language in ["ru", "en"] { for code in codes + ["meet_asleep"] where !Words(language).has("error_\(code)") { Checks.note("\(language): \(code)") } }
    }
    await Checks.check("exchange: only fnq's codes are taken for one") {
        same(PairingCode.read(" FNQ1.abc_-\n"), "FNQ1.abc_-")
        for other in ["", "https://example.com", "fnq1.abc", "xFNQ1.abc", "FNQ2.abc", "FNQ1.a b", "FNQ1." + String(repeating: "a", count: 5000)] { same(PairingCode.read(other), nil) }
    }
    await Checks.check("exchange: by itself not at every glance") {
        let now = Date.now
        yes(Pace.isDue(after: nil, now: now) && Pace.isDue(after: now - 301, now: now) && Pace.isDue(after: now + 60, now: now))
        yes(!Pace.isDue(after: now - 290, now: now) && !Pace.isDue(after: now, now: now))
    }
    await Checks.check("exchange: a code pairs, and the folders of the computer are there") {
        try await inFolder { dir in
            let hub = try await hub(in: dir), desk = hub.fnq!.core as! StandIn
            hub.go(.link)
            desk.desk.brings = [request(["op": "folder_create", "name": "С компьютера"])]
            (desk.desk.tells.keptBoth, desk.desk.tells.missingFiles, desk.desk.tells.leftAlone) = (2, 1, 3)
            let drawn = hub.cardsChanged
            hub.exchange.name = "  Карманный "
            await hub.exchange.pair("\(StandIn.code)\n")
            same(desk.desk.phone, "Карманный")
            same(hub.exchange.computers.map(\.name), ["Desk"])
            yes(hub.exchange.run == nil && hub.exchange.trouble == nil && hub.linkAnswered)
            same(hub.place, .link)
            same(Outcome.lines(hub.exchange.result!, hub.words), ["На телефоне: добавлено 1.", "Карточек, которых теперь две: 2. Их текст изменили на обоих устройствах, и обе версии лежат рядом.", "Файлов, которых не нашлось на компьютере: 1.", "Осталось как было: 3. Это то, чего не знает или не берёт другая сторона, например программы и файлы с другого компьютера."])
            yes(hub.folders.contains { $0.name == "С компьютера" })
            yes(hub.cardsChanged > drawn)
            // Nothing new: that is said too, and an empty name becomes the usual one.
            hub.exchange.name = " "
            await hub.exchange.pair(StandIn.code)
            same(desk.desk.phone, "iPhone")
            same(Outcome.lines(hub.exchange.result!, Words("en")), ["Nothing has changed on the phone."])
            // The code is nowhere on the disk.
            for file in FileManager.default.enumerator(at: dir, includingPropertiesForKeys: nil)!.allObjects.compactMap({ $0 as? URL }) { if let data = try? Data(contentsOf: file) { yes(data.range(of: Data("made-up".utf8)) == nil) } }
        }
    }
    await Checks.check("exchange: what goes wrong is said, and the next try is free") {
        try await inFolder { dir in
            let hub = try await hub(in: dir), desk = hub.fnq!.core as! StandIn
            await hub.exchange.pair("https://example.com/")
            same(hub.exchange.trouble, "meet_bad_code")
            same(desk.desk.calls, 0)
            await hub.exchange.pair("FNQ1.old")
            same(hub.exchange.trouble, "meet_broken")
            same(hub.toast?.text, "Обмен не получился")
            yes(!hub.linkAnswered)
            for code in ["meet_unreachable", "meet_stopped", "meet_we_are_old"] { desk.desk.fails = code; await hub.exchange.pair(StandIn.code); same(hub.exchange.trouble, code) }
            desk.desk.fails = nil
            await hub.exchange.pair(StandIn.code)
            same(hub.exchange.trouble, nil)
            await hub.exchange.exchange(with: Computer(id: "nobody", name: "x", seen: 0))
            same(hub.exchange.trouble, "not_found")
        }
    }
    await Checks.check("exchange: it can be broken off, and the app goes on meanwhile") {
        try await inFolder { dir in
            let hub = try await hub(in: dir), desk = hub.fnq!.core as! StandIn
            desk.desk.thinks = true
            let pairing = Task { await hub.exchange.pair(StandIn.code) }
            try await until("it runs") { hub.exchange.run != nil && desk.desk.calls == 1 }
            _ = try await hub.fnq!.addFolder("Пока идёт обмен", in: nil)
            await hub.exchange.byItself()
            await hub.exchange.pair(StandIn.code) // a second one does not begin
            same(desk.desk.calls, 1)
            hub.exchange.breakOff()
            yes(hub.exchange.run!.stopping)
            await pairing.value
            same(hub.exchange.trouble, "meet_broken_off")
            same(hub.folders.contains { $0.name == "Пока идёт обмен" }, false)
            await hub.refresh()
            yes(hub.folders.contains { $0.name == "Пока идёт обмен" })
            // The same when the system has put the app away: then nobody has stopped it.
            let again = Task { await hub.exchange.pair(StandIn.code) }
            try await until("it runs again") { desk.desk.calls == 2 }
            hub.exchange.wentAway()
            desk.breakOff()
            await again.value
            same(hub.exchange.trouble, "meet_asleep")
        }
    }
    await Checks.check("exchange: what fails behind the system's question is tried once more after it") {
        try await inFolder { dir in
            let hub = try await hub(in: dir), desk = hub.fnq!.core as! StandIn
            (desk.desk.fails, desk.desk.thinks) = ("meet_unreachable", true)
            let pairing = Task { await hub.exchange.pair(StandIn.code) }
            try await until("it runs") { desk.desk.calls == 1 }
            hub.exchange.isInFront(false)
            desk.desk.thinks = false
            try await Task.sleep(for: .milliseconds(200))
            same(desk.desk.calls, 1)
            desk.desk.fails = nil
            hub.exchange.isInFront(true)
            await pairing.value
            same(desk.desk.calls, 2)
            same(hub.exchange.trouble, nil)
        }
    }
    await Checks.check("exchange: by itself it is quiet, and waits after an undoing") {
        try await inFolder { dir in
            let keys = KeyList()
            let hub = try await hub(in: dir, keys: keys), desk = hub.fnq!.core as! StandIn
            await hub.exchange.byItself()
            same(desk.desk.calls, 0) // no computer
            await hub.exchange.pair(StandIn.code)
            hub.hush()
            await hub.exchange.byItself()
            same(desk.desk.calls, 1) // just now
            desk.longAgo()
            await hub.exchange.load()
            desk.desk.fails = "meet_unreachable"
            await hub.exchange.byItself()
            same(desk.desk.calls, 2)
            yes(hub.exchange.trouble == nil && hub.toast == nil)
            await hub.exchange.byItself()
            same(desk.desk.calls, 2) // it has just tried
            desk.desk.fails = nil
            desk.desk.brings = [request(["op": "folder_create", "name": "Новая"])]
            await hub.exchange.exchange(with: hub.exchange.computers[0])
            yes(hub.folders.contains { $0.name == "Новая" })
            await hub.exchange.undo()
            same(hub.exchange.undone?.removed, 1)
            yes(!hub.folders.contains { $0.name == "Новая" })
            yes(hub.exchange.paused)
            desk.longAgo()
            hub.exchange.begin(name: nil, paused: true) // as after a new start
            await hub.exchange.load()
            await hub.exchange.byItself()
            same(desk.desk.calls, 3)
            await hub.exchange.undo()
            same(hub.toast?.text, hub.words("nothingToUndo"))
            // The state is kept, and a word of the person ends it.
            hub.keepNow()
            let settings = Sealed<Hub.Settings>("settings", in: dir.appending(path: "data/main"), key: keys.keys["main"]!)
            same(try settings.load()?.exchangePaused, true)
            await hub.exchange.exchange(with: hub.exchange.computers[0])
            same(hub.exchange.paused, false)
            same(try settings.load()?.exchangePaused, nil)
            await hub.exchange.forget(hub.exchange.computers[0])
            same(hub.exchange.computers, [])
        }
    }
    await Checks.check("exchange: settings of the version before are still read") {
        try await inFolder { dir in
            struct Old: Codable { var off: Set<String>; var linkAnswered: Bool }
            let keys = KeyList()
            _ = try await hub(in: dir, keys: keys, filled: false)
            try Sealed<Old>("settings", in: dir.appending(path: "data/main"), key: keys.keys["main"]!).save(Old(off: ["example.com"], linkAnswered: true))
            let hub = try await hub(in: dir, keys: keys, filled: false)
            yes(hub.linkAnswered && hub.shield.isOff("example.com"))
            same(hub.exchange.name, "iPhone")
        }
    }
    await Checks.check("exchange: what somebody writes stays when its folder goes") {
        try await inFolder { dir in
            let hub = try await hub(in: dir), desk = hub.fnq!.core as! StandIn
            let food = hub.folders.first { $0.name == "Рецепты" }!, trip = hub.folders.first { $0.name == "Поездка" }!, maths = hub.folders[0]
            let card = try await hub.fnq!.addCard(on: food.id, title: "Суп", body: "вода")
            hub.open(URL(string: "http://127.0.0.1:9/a")!, folder: food.id, behind: true)
            hub.go(.folder(trip.id)); hub.go(.board(food.id)); hub.startTyping()
            hub.typing?.text = "не потеряй"
            desk.desk.brings = [request(["op": "folder_delete", "id": food.id]), request(["op": "folder_delete", "id": trip.id]), request(["op": "card_erase", "ids": [card.id]])]
            await hub.exchange.pair(StandIn.code)
            same(hub.place, .board(nil))
            same(hub.typing?.text, "не потеряй")
            same(hub.trail.places, [.home, .board(nil)])
            same(hub.tabs.all.map(\.folder), [nil])
            await hub.submit()
            yes(try await hub.fnq!.cards(on: nil).contains { $0.body == "не потеряй" })
            // An open card whose text the exchange has changed, and one that it has taken away with its board.
            let open = try await hub.fnq!.cards(on: maths.id).first { $0.title == "К экзамену" }!
            desk.desk.brings = [request(["op": "card_save", "id": open.id, "rev": open.rev, "title": open.title, "body": "с компьютера"])]
            await hub.exchange.pair(StandIn.code)
            await hub.save(open, title: open.title, body: "с телефона")
            let texts = try await hub.fnq!.cards(on: maths.id).map(\.body)
            yes(texts.contains("с компьютера") && texts.contains("с телефона"))
            await hub.save(card, title: "Суп", body: "вода и соль")
            yes(try await hub.fnq!.cards(on: nil).contains { $0.body == "вода и соль" })
            same(hub.toast?.text, hub.words("noteGone"))
            // One that the computer has thrown away: its text does not end in the trash.
            let thrown = try await hub.fnq!.addCard(on: maths.id, title: "Ряд", body: "")
            desk.desk.brings = [request(["op": "card_trash", "id": thrown.id])]
            await hub.exchange.pair(StandIn.code)
            await hub.save(thrown, title: "Ряд", body: "сходится")
            yes(try await hub.fnq!.cards(on: maths.id).contains { $0.body == "сходится" })
            // Somebody who is in a folder that goes is led out of it.
            hub.go(.folder(maths.id))
            desk.desk.brings = [request(["op": "folder_delete", "id": maths.id])]
            await hub.exchange.pair(StandIn.code)
            same(hub.place, .board(nil))
        }
    }
    await Checks.check("exchange: a backup that is opened meanwhile ends it first") {
        try await inFolder { dir in
            let hub = try await hub(in: dir), desk = hub.fnq!.core as! StandIn
            desk.desk.thinks = true
            let pairing = Task { await hub.exchange.pair(StandIn.code) }
            try await until("it runs") { desk.desk.calls == 1 }
            try await hub.takeCopy(from: CopyPlace(dir), name: "fnq-made-up", code: "code")
            await pairing.value
            yes(hub.exchange.run == nil && hub.exchange.computers.isEmpty && hub.folders.isEmpty)
        }
    }

    guard Far.program != nil else { print("--    exchange with a real core: it is not here (FNQ_DESK)"); return }
    await Checks.check("exchange: two real cores, over a real connection") {
        try await inFolder { dir in
            for name in ["computer", "phone"] { try FileManager.default.createDirectory(at: dir.appending(path: name), withIntermediateDirectories: true) }
            let far = try Far(dir.appending(path: "computer")), desk = Fnq(far)
            let hub = Hub(Setup(maker: Far.Maker(), keys: KeyList(), root: dir.appending(path: "phone"), downloads: dir.appending(path: "files"), store: .nonPersistent(), words: Words("ru")))
            await hub.open()
            same(hub.problem, nil)
            let theirs = try await desk.addFolder("С компьютера", in: nil)
            try await desk.addCard(on: theirs.id, title: "Карточка компьютера", body: "одна строка")
            _ = try await hub.fnq!.addFolder("С телефона", in: nil)
            await hub.refresh()

            await hub.exchange.pair(orderText("nowhere", port: far.port))
            same(hub.exchange.trouble, "meet_unreachable")
            await hub.exchange.pair(orderText("old", port: far.port))
            same(hub.exchange.trouble, "meet_broken")
            same(hub.exchange.computers, [])

            _ = order("hold", port: far.port)
            let code = orderText("code", port: far.port)
            let pairing = Task { await hub.exchange.pair(code) }
            try await until("it runs") { hub.exchange.run != nil }
            try await Task.sleep(for: .milliseconds(300))
            hub.exchange.breakOff()
            await pairing.value
            same(hub.exchange.trouble, "meet_broken_off")
            same(hub.folders.map(\.name), ["С телефона"])
            _ = order("open", port: far.port)

            // The code has not been used up by that.
            await hub.exchange.pair(code)
            same(hub.exchange.trouble, nil)
            same(hub.exchange.result?.name, "Desk")
            same(Set(hub.folders.map(\.name)), ["С компьютера", "С телефона"])
            same(Set(try await desk.folders().map(\.name)), ["С компьютера", "С телефона"])
            let card = try await hub.fnq!.cards(on: theirs.id)[0]
            same(card.title, "Карточка компьютера")

            // The same line changed on both, and a card of the phone.
            await hub.save(card, title: card.title, body: "строка телефона")
            _ = try await desk.save(try await desk.cards(on: theirs.id)[0], title: card.title, body: "строка компьютера")
            await hub.exchange.exchange(with: hub.exchange.computers[0])
            same(hub.exchange.trouble, nil)
            same(hub.exchange.result?.keptBoth, 1)
            let both: Set = ["строка телефона", "строка компьютера"]
            same(Set(try await hub.fnq!.cards(on: theirs.id).map(\.body)), both)
            same(Set(try await desk.cards(on: theirs.id).map(\.body)), both)

            await hub.addCard(on: theirs.id) { try await $0.addCard(on: theirs.id, title: "Карточка телефона") }
            _ = try await desk.addFolder("Потом", in: nil)
            await hub.exchange.exchange(with: hub.exchange.computers[0])
            yes(hub.folders.contains { $0.name == "Потом" })
            yes(try await desk.cards(on: theirs.id).contains { $0.title == "Карточка телефона" })
            await hub.exchange.undo()
            yes(!hub.folders.contains { $0.name == "Потом" })
            yes(try await desk.folders().contains { $0.name == "Потом" })

            _ = order("close", port: far.port)
            await hub.exchange.exchange(with: hub.exchange.computers[0])
            same(hub.exchange.trouble, "meet_unreachable")
            await hub.exchange.forget(hub.exchange.computers[0])
            same(hub.exchange.computers, [])
            same(hub.folders.count, 2)
        }
    }
}
