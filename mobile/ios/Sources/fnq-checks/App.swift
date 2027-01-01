import Foundation
@testable import FnqApp
@testable import FnqKit
import SwiftUI
import WebKit

final class KeyList: Keys, @unchecked Sendable {
    var keys: [String: Data] = [:]
    func read(_ name: String) throws -> Data? { keys[name] }
    func write(_ name: String, _ key: Data) throws { keys[name] = key }
    func remove(_ name: String) { keys[name] = nil }
}
@MainActor func hub(in dir: URL, keys: KeyList = KeyList(), door: Door? = nil, pages: URL? = nil, language: String = "ru", filled: Bool = true) async throws -> Hub {
    let hub = Hub(Setup(maker: StandInMaker(), keys: keys, root: dir.appending(path: "data"), downloads: dir.appending(path: "files"), door: door.map { d in { d } }, pages: pages, store: .nonPersistent(), words: Words(language)))
    await hub.open()
    if filled { try await MadeUp.fill(hub.fnq!); await hub.refresh() }
    return hub
}

@MainActor func appChecks() async {
    await Checks.check("every word and icon that the screens name is there") {
        let dir = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../FnqApp").standardizedFileURL
        var named = 0
        for file in try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) where file.pathExtension == "swift" {
            let text = try String(contentsOf: file, encoding: .utf8)
            for language in ["ru", "en"] {
                let words = Words(language)
                for m in text.matches(of: /words(?:\.count)?\(\s*"(\w+)"/) { named += 1; if !words.has(String(m.1)) { Checks.note("\(file.lastPathComponent): no word \(m.1) in \(language)") } }
                // Words that a condition picks.
                for m in text.matches(of: /words\((?:[^()"]*\? )"(\w+)" : "(\w+)"/) { for w in [m.1, m.2] where !words.has(String(w)) { Checks.note("no word \(w)") } }
            }
            for m in text.matches(of: /(?:Icon|Line|key|hint|step)\("([\w-]+)"/) where Drawings.ui[String(m.1)] == nil { Checks.note("\(file.lastPathComponent): no icon \(m.1)") }
        }
        yes(named > 100)
    }
    await Checks.check("what the core refuses has words of its own") {
        for language in ["ru", "en"] { for code in ["conflict", "not_found", "only_computer", "key_missing", "data_missing", "decrypt", "storage", "newer", "wrong_code", "bad_code", "backup_full", "backup_denied", "backup_missing", "backup_failed", "backup_broken", "backup_incomplete", "keychain"] where !Words(language).has("error_\(code)") { Checks.note("\(language): \(code)") } }
    }
    await Checks.check("a private tab leaves nothing behind") {
        try await inFolder { dir in
            let hub = try await hub(in: dir)
            let before = hub.count
            hub.open(URL(string: "http://127.0.0.1:9/secret")!, isPrivate: true)
            let page = hub.page!
            yes(page.isPrivate && !page.view.configuration.websiteDataStore.isPersistent && hub.showsPrivate)
            yes(page.view.configuration.websiteDataStore !== hub.setup.store)
            hub.pageVisited(page)
            // A window that a private page opens is private as well.
            _ = hub.pageOpens(page, page.view.configuration, URL(string: "http://127.0.0.1:9/two"))
            same(hub.tabs.privates.count, 2)
            hub.keepNow()
            same(hub.history.visits, [])
            same(before, 0)
            let kept = try Sealed<Tabs>("tabs", in: hub.setup.root.appending(path: "main"), key: (hub.setup.keys as! KeyList).keys["main"]!).load()
            same(kept?.all.count, 0)
            let store = page.view.configuration.websiteDataStore
            hub.close(hub.tabs.privates.map(\.id))
            hub.open(URL(string: "http://127.0.0.1:9/again")!, isPrivate: true)
            yes(hub.page!.view.configuration.websiteDataStore !== store)
        }
    }
    await Checks.check("tabs and history are there again after the app was closed") {
        try await inFolder { dir in
            let keys = KeyList()
            let first = try await hub(in: dir, keys: keys)
            first.open(URL(string: "http://127.0.0.1:9/kept")!, folder: first.folders[0].id)
            first.answerLink()
            first.keepNow()
            // Not a letter of it lies there in the clear.
            for name in ["tabs", "history", "settings"] { let raw = try Data(contentsOf: dir.appending(path: "data/main/\(name).sealed")); yes(raw.range(of: Data("127.0.0.1".utf8)) == nil) }
            let second = try await hub(in: dir, keys: keys, filled: false)
            same(second.tabs.all.map(\.url), ["http://127.0.0.1:9/kept"])
            yes(second.linkAnswered)
        }
    }
    await Checks.check("a sentence goes to the board of the tab's folder") {
        try await inFolder { dir in
            do {
                let server = try await Server()
                server.pages["/a"] = ("text/html", "<meta charset=utf-8><title>Орион</title><p id=a>Туманность светится</p>")
                let url = server.url("/a")
                let hub = try await hub(in: dir)
                let space = hub.folders.first { $0.name == "Космос" }!
                hub.open(url, folder: space.id)
                let page = hub.page!
                try await until("the page is there") { page.title == "Орион" && !page.isLoading }
                _ = try await page.view.evaluateJavaScript("getSelection().selectAllChildren(document.getElementById('a')); 1")
                hub.pageSends(await page.selected(), to: .board, from: page)
                try await until("the card is there") { try await hub.fnq!.cards(on: space.id).count == 1 }
                let card = try await hub.fnq!.cards(on: space.id)[0]
                same(card.source, Source(url: url.absoluteString, title: "Орион", quote: "Туманность светится"))
                try await until("it says so") { hub.toast?.text == "На доске «Космос»" }
                hub.toast?.run?()
                same(hub.place, .board(space.id))
                same(hub.card, card.id)
            }
        }
    }
    await Checks.check("gifts of the share extension find their place") {
        try await inFolder { dir in
            let door = try Door(dir: dir.appending(path: "door"), key: Data(repeating: 3, count: 32))
            let hub = try await hub(in: dir, door: door)
            same(door.rooms().map(\.name), hub.folders.map(\.name))
            let food = hub.folders.first { $0.name == "Рецепты" }!
            try door.put(.init(folder: food.id, title: "Пирог", url: "https://example.net/pie", text: ""))
            try door.put(.init(folder: food.id, title: "", url: "", text: "Просто мысль"))
            try door.put(.init(folder: "gone", title: "Без места", url: "https://example.net/x", text: ""))
            try door.put(.init(folder: nil, title: "x", url: "javascript:alert(1)", text: ""))
            await hub.fetchGifts()
            yes(hub.folder(food.id)!.items.contains { $0.title == "Пирог" })
            same(try await hub.fnq!.cards(on: food.id).map(\.body), ["Просто мысль"])
            same(try await hub.fnq!.putAway().map(\.title), ["Без места"])
            await hub.fetchGifts()
            same(try await hub.fnq!.cards(on: food.id).count, 1)
        }
    }
    await Checks.check("links from other apps open pages and nothing else") {
        try await inFolder { dir in
            let hub = try await hub(in: dir, filled: false)
            for bad in ["fnq://open?url=javascript:alert(1)", "fnq://open?url=file:///etc/passwd", "fnq://delete", "fnq-page://app/board.html", "fnq://open"] { hub.received(URL(string: bad)!) }
            same(hub.tabs.all.count, 0)
            hub.received(URL(string: "fnq://open?url=http%3A%2F%2F127.0.0.1%3A9%2Fa")!)
            same(hub.tabs.all.map(\.url), ["http://127.0.0.1:9/a"])
        }
    }
    await Checks.check("leafing through the folders goes round") {
        try await inFolder { dir in
            let hub = try await hub(in: dir)
            hub.go(.tabs(hub.folders[0].id))
            var names: [String] = []
            for _ in hub.folders { names.append(hub.folder(hub.here)!.name); hub.leaf(1) }
            same(names, ["Математика", "Алгебра", "Космос", "Поездка", "Рецепты"])
            same(hub.folder(hub.here)?.name, "Математика")
            hub.leaf(-1)
            same(hub.folder(hub.here)?.name, "Рецепты")
            hub.back()
            same(hub.place, .home)
        }
    }
    await Checks.check("a card changed elsewhere is not written over") {
        try await inFolder { dir in
            let hub = try await hub(in: dir)
            let maths = hub.folders[0].id
            let card = try await hub.fnq!.cards(on: maths).first { $0.title == "К экзамену" }!
            _ = try await hub.fnq!.save(card, title: "С компьютера", body: "другое")
            await hub.save(card, title: "С телефона", body: "моё")
            let titles = try await hub.fnq!.cards(on: maths).map(\.title)
            yes(titles.contains("С компьютера") && titles.contains("С телефона"))
        }
    }
    await Checks.check("a download gets a harmless name of its own") {
        let dir = URL(filePath: "/x")
        @MainActor func place(_ name: String, _ taken: Set<String> = []) -> String { String(Downloads.place(for: name, in: dir) { taken.contains($0.lastPathComponent) }.path.dropFirst(3)) }
        same(place("a.pdf"), "a.pdf")
        same(place("a.pdf", ["a.pdf", "a 2.pdf"]), "a 3.pdf")
        same(place("../../etc/passwd"), "etcpasswd")
        same(place(".."), "file")
        same(place(".hidden"), "hidden")
        same(place("photo\u{202E}gpj.exe"), "photogpj.exe")
        yes(place(String(repeating: "я", count: 900) + ".txt").count <= 104)
    }
    await Checks.check("the board's page hands files, links and texts to the app") {
        same(OwnPage.gift("https://example.com/", nil), .link(URL(string: "https://example.com/")!))
        same(OwnPage.gift("data:text/plain;base64,YQ==", "a.txt"), .file(Data("a".utf8), name: "a.txt"))
        same(OwnPage.gift("data:image/png;base64,YQ==", nil), .file(Data("a".utf8), name: "fnq.png"))
        same(OwnPage.gift("mailto:a@example.com", nil), .other(URL(string: "mailto:a@example.com")!))
        for bad in ["javascript:alert(1)", "sms:1", "file:///etc/passwd", "data:text/html,hi", "fnq-page://app/board.html"] { same(OwnPage.gift(bad, nil), nil) }
    }
    await Checks.check("a card's text reads well in the list") {
        same(String(CardRow.readable("# Ряды\n- [ ] один\n- [x] два\n- три\n**жирно**\n![схема](fnq-file:1)").characters), "Ряды\n☐ один\n☑ два\n• три\nжирно\nсхема")
    }
    await Checks.check("a wrong code leaves everything as it was, a right one brings the copy") {
        try await inFolder { dir in
            let hub = try await hub(in: dir)
            try FileManager.default.createDirectory(at: dir.appending(path: "disk/fnq Backups"), withIntermediateDirectories: true)
            let place = CopyPlace(dir.appending(path: "disk"))
            same(try place.reach { $0.lastPathComponent }, "fnq Backups")
            await fails("wrong_code") { try await hub.takeCopy(from: place, name: "fnq-made-up", code: "nonsense") }
            same(hub.folders.count, 5)
            try await hub.takeCopy(from: place, name: "fnq-made-up", code: "code")
            same(hub.folders.count, 0)
            same(hub.place, .home)
        }
    }
}

/// The board's page as the app shows it: made out of the extension, with the core behind the bridge.
@MainActor func pageChecks() async {
    let pages = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../pages").standardizedFileURL
    guard FileManager.default.fileExists(atPath: pages.appending(path: "board.html").path) else { print("--    board: its page is not here (mobile/pages/build.mjs)"); return }
    await Checks.check("board: the page shows the cards, and hears of new ones") {
        try await inFolder { dir in
            let hub = try await hub(in: dir, pages: pages)
            let maths = hub.folders[0].id, own = hub.board(maths)!
            own.load("board.html", ["folder": maths])
            func text() async -> String { (try? await own.view.callAsyncJavaScript("return document.body.innerText", contentWorld: .defaultClient)) as? String ?? "" }
            try await until("the cards are drawn") { await text().contains("Площадь под кривой") }
            yes(await text().contains("Определённый интеграл равен"))
            // They are there to be read, and not only somewhere on the canvas.
            func away() async -> Int { (try? await own.view.callAsyncJavaScript("return [...document.querySelectorAll('#plane .card')].filter((e) => { const r = e.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight || r.width < 120; }).length", contentWorld: .defaultClient)) as? Int ?? -1 }
            same(await away(), 0)
            // One name of the board and one row of keys: the app has the name already.
            let rows = (try? await own.view.callAsyncJavaScript("return new Set([...document.querySelectorAll('header button, #find')].filter((e) => e.getClientRects().length).map((e) => Math.round(e.getBoundingClientRect().top))).size + ' ' + document.querySelector('#where').getClientRects().length + ' ' + (document.documentElement.scrollWidth <= innerWidth)", contentWorld: .defaultClient)) as? String
            same(rows, "1 0 true")
            // The same board again is not loaded again.
            _ = try? await own.view.callAsyncJavaScript("globalThis.stays = true; return 1", contentWorld: .defaultClient)
            own.load("board.html", ["folder": maths])
            try await Task.sleep(for: .milliseconds(300))
            same((try? await own.view.callAsyncJavaScript("return globalThis.stays === true", contentWorld: .defaultClient)) as? Bool, true)
            await hub.addCard(on: maths) { try await $0.addCard(on: maths, title: "Только что") }
            try await until("a new card comes") { await text().contains("Только что") }
        }
    }
}

/// Draws every screen the way it will look on an iPhone. Good for a first look: the system's own parts look different there.
@MainActor func drawPictures(into dir: URL) async throws {
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    @MainActor func trial(_ dir: URL, _ language: String) async throws -> Hub { try await hub(in: dir, language: language) }
    try await inFolder { work in
        let hub = try await hub(in: work)
        let maths = hub.folders[0]
        for (title, url) in [("Интеграл", "https://example.com/integral"), ("Производная сложной функции", "https://example.com/chain"), ("Задача 12", "https://example.com/12")] { hub.open(URL(string: url)!, title: title, folder: maths.id, behind: true) }
        @MainActor func draw(_ name: String, size: CGSize = CGSize(width: 390, height: 844), _ view: some View) async throws {
            let host = NSHostingView(rootView: view.frame(width: size.width, height: size.height).background(Color.bg))
            host.frame = CGRect(origin: .zero, size: size)
            let window = NSWindow(contentRect: host.frame, styleMask: .borderless, backing: .buffered, defer: false)
            window.contentView = host
            window.appearance = NSAppearance(named: .darkAqua)
            host.layoutSubtreeIfNeeded()
            try await Task.sleep(for: .milliseconds(400))
            guard let picture = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return }
            host.cacheDisplay(in: host.bounds, to: picture)
            try picture.representation(using: .png, properties: [:])?.write(to: dir.appending(path: "\(name).png"))
            window.contentView = nil
        }
        @MainActor func screen(_ name: String, _ place: Place) async throws { hub.go(place); try await draw(name, RootView(hub)) }
        try await screen("1-home", .home)
        try await screen("2-tabs", .tabs(maths.id))
        try await screen("3-folder", .folder(maths.id))
        try await screen("4-board", .board(maths.id))
        try await screen("5-link", .link)
        for language in ["ru", "en"] {
            let hub = try await trial(work.appending(path: language), language), desk = hub.fnq!.core as! StandIn
            hub.go(.link)
            @MainActor func link(_ name: String) async throws { try await draw("5-link-\(name)-\(language)", size: CGSize(width: 390, height: 1100), RootView(hub)) }
            try await link("connect")
            desk.desk.fails = "meet_unreachable"
            await hub.exchange.pair(StandIn.code)
            try await link("trouble")
            (desk.desk.fails, desk.desk.thinks) = (nil, true)
            let pairing = Task { await hub.exchange.pair(StandIn.code) }
            try await Task.sleep(for: .milliseconds(100))
            try await link("running")
            (desk.desk.tells.added, desk.desk.tells.changed, desk.desk.tells.keptBoth, desk.desk.tells.leftAlone) = (12, 3, 1, 2)
            desk.desk.thinks = false
            await pairing.value
            try await link("done")
            desk.desk.brings = [#"{"op":"ping"}"#]
            await hub.exchange.exchange(with: hub.exchange.computers[0])
            await hub.exchange.undo()
            try await link("undone")
        }
        try await screen("6-private", .privates)
        hub.go(.home)
        hub.typing = Typing(what: .address(tab: nil, folder: nil, isPrivate: false), text: "инт")
        try await draw("7-typing", RootView(hub))
        hub.typing = nil
        let card = try await hub.fnq!.cards(on: maths.id)[1]
        hub.go(.folder(maths.id))
        for (name, sheet) in [("more", Sheet.more), ("save", .save(Site(title: "x", url: "https://example.com"), tab: nil)), ("history", .history), ("blocking", .blocking), ("folder", .folder(maths, parent: nil)), ("boards", .boards), ("card", .card(card)), ("copies", .copies), ("downloads", .downloads)] {
            try await draw("8-\(name)", SheetView(hub: hub, sheet: sheet).background(Color.surface))
        }
    }
    print("pictures are in \(dir.path)")
}

/// The icon of the app: the star on the sky, as on the computer. An iPhone rounds the corners itself.
@MainActor func drawIcon(_ file: URL) throws {
    let renderer = ImageRenderer(content: Logo().foregroundStyle(.white).frame(width: 700, height: 700).frame(width: 1024, height: 1024)
        .background(LinearGradient(colors: [Color(red: 0.114, green: 0.129, blue: 0.314), Color(red: 0.039, green: 0.047, blue: 0.086)], startPoint: .top, endPoint: .bottom)))
    renderer.isOpaque = true
    guard let picture = renderer.cgImage, let out = CGImageDestinationCreateWithURL(file as CFURL, "public.png" as CFString, 1, nil) else { throw Failure("picture") }
    CGImageDestinationAddImage(out, picture, nil)
    CGImageDestinationFinalize(out)
}
