import FnqKit
import Foundation
import Observation
import WebKit

/// What the app brings from outside: the real core or a stand-in, the places on the disk, the lists.
public struct Setup {
    public var maker: CoreMaker
    public var keys: Keys
    public var root: URL
    public var downloads: URL
    /// The folder that the share extension writes into, and the key for it.
    public var door: (() throws -> Door)?
    /// The board's page and what it loads. Without it a board is only a list.
    public var pages: URL?
    /// Texts of the lists and their version.
    public var lists: (texts: @Sendable () throws -> [String], version: String)?
    public var store: WKWebsiteDataStore
    public var words: Words
    /// How long the app waits before it exchanges by itself again.
    public var rest = Pace.rest
    public init(maker: CoreMaker, keys: Keys, root: URL, downloads: URL, door: (() throws -> Door)? = nil, pages: URL? = nil, lists: (texts: @Sendable () throws -> [String], version: String)? = nil, store: WKWebsiteDataStore = .default(), words: Words = Words()) {
        (self.maker, self.keys, self.root, self.downloads, self.door, self.pages, self.lists, self.store, self.words) = (maker, keys, root, downloads, door, pages, lists, store, words)
    }
}

public indirect enum Sheet: Identifiable, Equatable {
    case more, save(Site, tab: String?), move(String), history, downloads, putAway, blocking, card(Card), folder(Folder?, parent: String?, then: Sheet? = nil), boards, copies, scan
    public var id: String {
        switch self {
        case .more: "more"; case .save: "save"; case .move: "move"; case .history: "history"; case .downloads: "downloads"; case .putAway: "putAway"; case .blocking: "blocking"
        case .card(let c): "card \(c.id)"; case .folder(let f, _, _): "folder \(f?.id ?? "")"; case .boards: "boards"; case .copies: "copies"; case .scan: "scan"
        }
    }
}
public struct Toast: Equatable, Identifiable {
    public let id = UUID()
    let text: String
    var action: String?
    var run: (() -> Void)?
    public static func == (a: Toast, b: Toast) -> Bool { a.id == b.id }
}
/// What is typed into the field below, and for whom.
struct Typing: Equatable {
    enum What: Equatable { case address(tab: String?, folder: String?, isPrivate: Bool), folder(String), note }
    var what: What
    var text = ""
}

/// The state of the whole app. The screens show it and call it, and it calls the core and the browser.
@MainActor @Observable public final class Hub {
    let words: Words
    @ObservationIgnored let setup: Setup
    @ObservationIgnored let opening: Opening
    public private(set) var fnq: Fnq?
    /// Why the data did not open.
    private(set) var problem: Failure?

    private(set) var folders: [Folder] = []
    private(set) var boards = Boards()
    private(set) var shelf: [String: [Entry.Thing]] = [:]
    private(set) var books: [Book] = []
    private(set) var todos: [Todo] = []
    private(set) var pictures: [String: PlatformImage] = [:]
    /// Grows with every change of cards, so that lists of them read anew.
    private(set) var cardsChanged = 0

    private(set) var tabs = Tabs()
    private(set) var trail = Trail()
    private(set) var history = History()
    private(set) var thumbs: [String: PlatformImage] = [:]
    var sheet: Sheet?
    private(set) var toast: Toast?
    var typing: Typing?
    private(set) var questions: [Question] = []
    var asList = false
    /// The card that a board shows first.
    var card: String?
    private(set) var linkAnswered: Bool

    let shield = Shield()
    let downloads: Downloads
    let exchange = Exchange()
    @ObservationIgnored private var pages: [String: SitePage] = [:]
    @ObservationIgnored private var asleep: [String: Any] = [:]
    @ObservationIgnored private var secret: WKWebsiteDataStore?
    @ObservationIgnored private(set) var ownPage: OwnPage?
    @ObservationIgnored private var keeper: Keeper?
    @ObservationIgnored private var saving: Task<Void, Never>?
    @ObservationIgnored private var door: Door?

    /// Files of the phone itself, sealed with a key made from the storage key.
    struct Keeper { let tabs: Sealed<Tabs>, history: Sealed<History>, settings: Sealed<Settings> }
    /// What a later version adds is optional, because the file of an earlier one does not have it.
    struct Settings: Codable { var off: Set<String> = []; var linkAnswered = false; var phoneName: String?; var exchangePaused: Bool? }

    public init(_ setup: Setup) {
        (self.setup, words) = (setup, setup.words)
        opening = Opening(root: setup.root, maker: setup.maker, keys: setup.keys)
        downloads = Downloads(setup.downloads)
        linkAnswered = false
        exchange.hub = self
        downloads.told = { [weak self] key, name in guard let self else { return }; say(words(key, name), key == "downloadDone" ? words("openIt") : nil) { [weak self] in self?.sheet = .downloads } }
    }

    /* ---------- beginning ---------- */

    /// `fill` puts made-up data in, for a trial.
    public func start(fill: ((Fnq) async -> Void)? = nil) async {
        await open()
        if let fill, let fnq { await fill(fnq); await refresh() }
        Task { await exchange.byItself() }
        if let lists = setup.lists { await shield.prepare(lists.texts, version: lists.version) } else { await shield.prepare({ throw Failure("lists") }, version: "none") }
    }
    func open() async {
        do {
            let opening = opening
            let opened = try await Task.detached { try opening.open() }.value
            take(opened)
            await refresh()
            await exchange.load()
            problem = nil
            await fetchGifts()
        } catch { problem = error as? Failure ?? Failure("storage", "\(error)") }
    }
    private func take(_ opened: Opening.Opened) {
        fnq = Fnq(opened.core)
        let keeper = Keeper(tabs: Sealed("tabs", in: opened.dir, key: opened.key), history: Sealed("history", in: opened.dir, key: opened.key), settings: Sealed("settings", in: opened.dir, key: opened.key))
        self.keeper = keeper
        // These are only conveniences: if one is broken, the app begins without it.
        if tabs.all.isEmpty, let kept = try? keeper.tabs.load() { tabs = kept; tabs.select(nil) }
        history = (try? keeper.history.load()) ?? History()
        let settings = (try? keeper.settings.load()) ?? Settings()
        settings.off.forEach { shield.turn($0, off: true) }
        linkAnswered = settings.linkAnswered
        exchange.begin(name: settings.phoneName, paused: settings.exchangePaused ?? false)
        ownPage?.end()
        ownPage = nil
    }
    /// Writes a moment later, so that a quick row of changes is one.
    private func keep() {
        saving?.cancel()
        saving = Task { try? await Task.sleep(for: .seconds(1)); if !Task.isCancelled { keepNow() } }
    }
    public func keepNow() {
        try? keeper?.tabs.save(tabs.kept)
        try? keeper?.history.save(history)
        try? keeper?.settings.save(Settings(off: shield.off, linkAnswered: linkAnswered, phoneName: exchange.name == Exchange.usual ? nil : exchange.name, exchangePaused: exchange.paused ? true : nil))
    }

    /// Reads everything that the screens show. It is small: names, not contents.
    func refresh() async {
        guard let fnq else { return }
        do {
            async let folders = fnq.folders(), boards = fnq.boards(), entries = fnq.shelf(of: nil), books = fnq.books(), todos = fnq.tasks(names: names)
            var shelf: [String: [Entry.Thing]] = [:]
            for case .thing(let t) in try await entries { shelf[t.folder, default: []].append(t) }
            (self.folders, self.boards, self.shelf, self.books, self.todos) = (Self.inOrder(try await folders), try await boards, shelf, try await books, Todo.open(try await todos, today: Todo.today()))
            try? tellDoor()
            await loadPictures()
        } catch { failed(error) }
    }
    /// Everything that can have cards on it, except the shared board.
    private var rooms: Set<String> { Set(folders.map(\.id) + boards.boards.map(\.id)) }
    /// After an exchange: everything anew, and nobody is left standing in a folder that is gone.
    func readAnew() async {
        let before = rooms
        await refresh()
        let gone = before.subtracting(rooms)
        if !gone.isEmpty {
            gone.forEach { tabs.forget(folder: $0) }
            var writes = false
            if case .board(let id?) = place, gone.contains(id) {
                // A note in the field below goes to the shared board. One on the canvas stays on the screen until it is finished.
                if typing?.what == .note { trail.swap(.board(nil)) } else if !asList, let ownPage { writes = await ownPage.isWriting() }
            }
            let here = place
            trail.drop { place in
                switch place {
                case .folder(let id), .board(let id?), .tabs(let id?): gone.contains(id) && !(writes && place == here)
                default: false
                }
            }
            if place != here { arrived() }
            keep()
        }
        tellCards()
    }
    /// The line on the home page has its answer.
    func isPaired() { linkAnswered = true; keepNow() }
    private var names: (board: String, tasks: String) { (words("homeBoard"), words("tasks")) }
    private func loadPictures() async {
        for folder in folders {
            for case (let file, let bytes)? in [folder.look?.avatar?.file, folder.look?.cover.file] where pictures[file] == nil && bytes < 1 << 20 {
                if let data = try? await fnq?.file(file, bytes: bytes) { pictures[file] = PlatformImage(data: data) }
            }
        }
    }
    /// Folders with those inside behind them, as one leafs through them.
    static func inOrder(_ all: [Folder]) -> [Folder] {
        var (out, seen) = ([Folder](), Set<String>())
        func add(_ parent: String?) { for f in all where f.parent == parent && seen.insert(f.id).inserted { out.append(f); add(f.id) } }
        add(nil)
        // One whose parent this version does not see must not disappear.
        return out + all.filter { !seen.contains($0.id) }
    }
    func folder(_ id: String?) -> Folder? { id.flatMap { id in folders.first { $0.id == id } } }
    func depth(_ folder: Folder) -> Int {
        var (n, at) = (0, folder.parent)
        while let up = self.folder(at), n < 20 { n += 1; at = up.parent }
        return n
    }

    /// Does something with the core and reads everything anew.
    @discardableResult
    func act(_ work: (Fnq) async throws -> Void) async -> Bool {
        guard let fnq else { return false }
        do { try await work(fnq); await refresh(); return true } catch { failed(error); await refresh(); return false }
    }
    func sentence(for code: String) -> String { let key = "error_\(code)"; return words.has(key) ? words(key) : words("error_other") }
    func failed(_ error: Error) { say(sentence(for: (error as? Failure)?.code ?? "other")) }
    func say(_ text: String, _ action: String? = nil, _ run: (() -> Void)? = nil) {
        let new = Toast(text: text, action: action, run: run)
        toast = new
        Task { try? await Task.sleep(for: .seconds(action == nil ? 3 : 6)); if toast == new { toast = nil } }
    }
    func hush() { toast = nil }

    /* ---------- going places ---------- */

    var place: Place { trail.now }
    /// The folder that one is in now.
    var here: String? {
        switch place {
        case .page: tabs.now?.folder
        case .folder(let id): id
        case .tabs(let id): id
        case .board(let id): folder(id) != nil ? id : boards.boards.first { $0.id == id }?.folder
        case .home, .privates, .link: nil
        }
    }
    func go(_ place: Place) {
        (typing, toast) = (nil, nil)
        if case .page(let id) = self.place, place != self.place { picture(of: id) }
        trail.go(place)
        arrived()
    }
    private func arrived() { if case .page(let id) = place { tabs.select(id); pages[id]?.wake(); sleepOthers() } }
    func back() {
        if typing != nil { typing = nil; return }
        if case .page = place, let page, page.canGoBack { page.goBack(); return }
        if case .page(let id) = place { picture(of: id) }
        trail.back()
        arrived()
    }
    var canGoBack: Bool { if case .page = place, page?.canGoBack == true { true } else { trail.canGoBack } }

    /// The folders one leafs through: those without a folder come first if there are any such tabs.
    var row: [String?] { (tabs.of(nil).isEmpty ? [] : [nil]) + folders.map { $0.id } }
    /// Like going from one desktop of the Mac to the next.
    func leaf(_ way: Int) {
        let row = row
        guard !row.isEmpty else { return }
        let outside: Int = way > 0 ? -1 : row.count
        let next: Int = (row.firstIndex(of: here) ?? outside) + way + row.count
        let to: String? = row[next % row.count]
        switch place {
        case .page: if let tab = tabs.latest(of: to) { picture(of: tabs.current ?? ""); trail.swap(.page(tab.id)) } else { trail.swap(.tabs(to)) }
        case .folder: trail.swap(to == nil ? .tabs(nil) : .folder(to!))
        case .board: trail.swap(.board(to))
        default: trail.swap(.tabs(to))
        }
        arrived()
        say(folder(to)?.name ?? words("noFolderTabs"))
    }
    func showTabs() {
        if let tab = tabs.now, case .page = place { go(tab.isPrivate ? .privates : .tabs(tab.folder)); return }
        if case .tabs = place { if let tab = tabs.latest(of: here) { go(.page(tab.id)) }; return }
        // From the home page to where the last tab was.
        go(.tabs(here ?? tabs.all.filter { !$0.isPrivate }.max { $0.used < $1.used }?.folder ?? (tabs.of(nil).isEmpty ? folders.first?.id : nil)))
    }
    /// The number on the key.
    var count: Int {
        switch place {
        case .home, .link: tabs.all.filter { !$0.isPrivate }.count
        case .privates: tabs.privates.count
        case .page: tabs.now.map { tabs.beside($0).count } ?? 0
        default: tabs.of(here).count
        }
    }

    /* ---------- tabs ---------- */

    var page: SitePage? { tabs.now.map(web) }
    /// The web view of a tab, made when it is first looked at.
    func web(_ tab: Tab) -> SitePage {
        if let page = pages[tab.id] { return page }
        let page = SitePage(id: tab.id, isPrivate: tab.isPrivate, configuration: SitePage.configuration(store: store(tab.isPrivate)), shield: shield)
        page.host = self
        page.view.name(words)
        pages[tab.id] = page
        if let state = asleep.removeValue(forKey: tab.id) { page.view.interactionState = state } else if let url = URL(string: tab.url) { page.load(url) }
        return page
    }
    private func store(_ isPrivate: Bool) -> WKWebsiteDataStore {
        guard isPrivate else { return setup.store }
        if let secret { return secret }
        let new = WKWebsiteDataStore.nonPersistent()
        secret = new
        return new
    }
    /// Pages that nobody has looked at for long give their memory back. Where they were is remembered.
    private func sleepOthers() {
        let awake = tabs.all.filter { pages[$0.id] != nil }.sorted { $0.used > $1.used }
        for tab in awake.dropFirst(8) where tab.id != tabs.current {
            guard let page = pages.removeValue(forKey: tab.id) else { continue }
            asleep[tab.id] = page.view.interactionState
            page.end()
        }
    }
    func open(_ url: URL, title: String = "", folder: String? = nil, isPrivate: Bool = false, from: String? = nil, behind: Bool = false) {
        let tab = tabs.open(url.absoluteString, title: title, folder: folder, isPrivate: isPrivate, from: from, behind: behind)
        keep()
        if behind { say(words("tabOpened"), words("openIt")) { [weak self] in self?.go(.page(tab.id)) } } else { go(.page(tab.id)) }
    }
    func close(_ ids: [String]) {
        for id in ids {
            pages.removeValue(forKey: id)?.end()
            asleep[id] = nil
            thumbs[id] = nil
        }
        let next = tabs.now.flatMap { now in ids.contains(now.id) ? tabs.beside(now).last { !ids.contains($0.id) } : nil }
        let wasHere = place == .page(tabs.current ?? "")
        // With the last private tab goes everything that sites knew in them.
        if tabs.close(ids) { secret = nil; downloads.forgetPrivate() }
        trail.drop { place in ids.contains { place == .page($0) } }
        if wasHere, let next { go(.page(next.id)) } else { arrived() }
        keep()
    }
    func move(tab: String, to folder: String?) { tabs.move(tab, to: folder); keep() }
    func picture(of id: String) {
        guard let page = pages[id], page.problem == nil else { return }
        let setup = WKSnapshotConfiguration()
        setup.snapshotWidth = 220
        page.view.takeSnapshot(with: setup) { [weak self] image, _ in MainActor.assumeIsolated { if let image, self?.tabs[id] != nil { self?.thumbs[id] = image } } }
    }
    func putAway(_ folder: String?) async {
        let some = tabs.of(folder).filter { Address.isWeb(URL(string: $0.url)) }
        guard !some.isEmpty, await act({ try await $0.putAway(some.map { Site(title: $0.name, url: $0.url) }) }) else { return }
        close(some.map(\.id))
        say(words.count("putAwayDone", some.count), words("openIt")) { [weak self] in self?.sheet = .putAway }
    }

    /* ---------- the field ---------- */

    func startTyping() {
        switch place {
        case .page(let id): typing = Typing(what: .address(tab: id, folder: tabs.now?.folder, isPrivate: tabs.now?.isPrivate ?? false), text: page?.url?.absoluteString ?? "")
        case .folder(let id): typing = Typing(what: .folder(id))
        case .board: typing = Typing(what: .note)
        case .privates: typing = Typing(what: .address(tab: nil, folder: nil, isPrivate: true))
        default: typing = Typing(what: .address(tab: nil, folder: here, isPrivate: false))
        }
    }
    func submit() async {
        guard let typed = typing else { return }
        typing = nil
        let text = typed.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        switch typed.what {
        case .address(let tab, let folder, let isPrivate):
            guard let url = Address.read(text) else { return }
            if let tab, let there = tabs[tab] { web(there).load(url) } else { open(url, folder: self.folder(folder)?.id, isPrivate: isPrivate) }
        case .folder(let id):
            guard let url = Address.read(text) else { return }
            open(url, folder: self.folder(id)?.id)
        case .note:
            guard case .board(let board) = place else { return }
            let lines = text.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
            // What did not get onto the board stays in the field.
            if await !addCard(on: board, { try await $0.addCard(on: board, title: lines.count > 1 ? String(lines[0]) : "", body: lines.count > 1 ? String(lines[1]) : text) }), typing == nil { typing = typed }
        }
    }

    /* ---------- boards ---------- */

    func name(ofBoard id: String?) -> String {
        guard let id else { return words("sharedBoard") }
        if folder(id) != nil { return words("folderBoardName") }
        return boards.boards.first { $0.id == id }?.name ?? words("board")
    }
    /// How a board is named where its folder is not seen.
    func wholeName(ofBoard id: String?) -> String { folder(id)?.name ?? name(ofBoard: id) }
    @discardableResult
    func addCard(on board: String?, _ work: (Fnq) async throws -> Void) async -> Bool {
        guard await act(work) else { return false }
        tellCards()
        return true
    }
    func trash(_ card: Card) async {
        guard await act({ try await $0.trash(card: card.id) }) else { return }
        tellCards()
        say(words("removed", card.title.isEmpty ? String((card.body.isEmpty ? card.source?.quote ?? "" : card.body).prefix(40)) : card.title), words("undo")) { [weak self] in
            Task { [weak self] in if let self, await act({ try await $0.restore(card: card.id) }) { tellCards() } }
        }
    }
    func tellCards() {
        cardsChanged += 1
        ownPage?.tell(["event": "data"])
    }
    /// From one board to another without a trail of all that one has looked at.
    func show(board: String?) { if case .board = place { trail.swap(.board(board)); arrived() } else { go(.board(board)) } }
    func board(_ id: String?) -> OwnPage? {
        guard let root = setup.pages, let fnq else { return nil }
        if ownPage == nil {
            ownPage = OwnPage(root: root, fnq: fnq, gives: { [weak self] in self?.take($0) }, changed: { [weak self] in
                self?.cardsChanged += 1
                Task { [weak self] in await self?.refresh() }
            })
        }
        return ownPage
    }
    private func take(_ gift: OwnPage.Gift) {
        switch gift {
        case .link(let url): open(url, folder: here)
        case .other(let url): Self.leave(to: url)
        case .file(let data, let name): downloads.keep(data, name: name)
        case .text(let text): copyToClipboard(text)
        }
    }
    private static func leave(to url: URL) {
        #if os(iOS)
        UIApplication.shared.open(url)
        #endif
    }
    /// Puts selected text on the board of the folder, with the page it comes from.
    func toBoard(_ quote: String, from page: SitePage) async {
        let board = tabs[page.id]?.folder
        let url = page.view.url?.absoluteString ?? "", title = page.title.isEmpty ? Address.shown(page.view.url) : page.title
        guard Address.isWeb(page.view.url) else { return }
        var made: Card?
        guard await act({ made = try await $0.addCard(on: board, title: title, source: Source(url: url, title: String(title.prefix(300)), quote: quote)) }) else { return }
        tellCards()
        say(words("onBoard", wholeName(ofBoard: board)), words("openIt")) { [weak self] in self?.card = made?.id; self?.go(.board(board)) }
    }
    /// Saves a card. If it was changed or removed elsewhere, as by an exchange, this text becomes a card next to the other one.
    func save(_ card: Card, title: String, body: String) async {
        guard title != card.title || body != card.body, let fnq else { return }
        do {
            // The core also writes into the trash, where nobody would find the text again.
            if try await fnq.save(card, title: title, body: body).trashed == true { try await fnq.restore(card: card.id); await refresh(); say(words("noteGone")) }
        } catch let e as Failure where ["conflict", "not_found"].contains(e.code) {
            // Perhaps only its place has changed.
            if let now = try? await fnq.cards(on: card.folder).first(where: { $0.id == card.id }), now.title == card.title, now.body == card.body, (try? await fnq.save(now, title: title, body: body)) != nil { tellCards(); return }
            // The board may be gone too.
            let there = card.folder == nil || card.folder == "home" || rooms.contains(card.folder!)
            guard await act({ try await $0.addCard(on: there ? card.folder : nil, title: title, body: body) }) else { return }
            say(words(e.code == "conflict" ? "noteConflict" : "noteGone"))
        } catch { failed(error) }
        tellCards()
    }

    /* ---------- the rest ---------- */

    func tick(_ todo: Todo) async { let names = names; if await act({ try await $0.tick(todo, names: names) }) { say(words("tickTask", todo.text)) } }
    func save(_ site: Site, to folder: Folder, bookmark: Bool) async {
        if await act({ if bookmark { try await $0.addBookmark(site, to: folder.id) } else { try await $0.addSite(site, to: folder.id) } }) {
            say(words("savedIn", folder.name), words("openIt")) { [weak self] in self?.go(.folder(folder.id)) }
        }
    }
    func removeFolder(_ folder: Folder) async {
        guard await act({ try await $0.remove(folder: folder.id) }) else { return }
        tabs.forget(folder: folder.id)
        trail.drop { [.folder(folder.id), .tabs(folder.id), .board(folder.id)].contains($0) }
        keep()
    }
    func answer(_ question: Question, _ value: String?) {
        questions.removeAll { $0.id == question.id }
        question.answer(value)
    }
    func answerLink() { linkAnswered = true; keep(); if place == .link { back() } }
    func turnShield(_ host: String, off: Bool) { shield.turn(host, off: off); keep(); page?.reload() }
    func forget(_ visits: Set<Int>) { history.remove(visits); keep() }
    func clearHistory(since: Date) {
        history.clear(since: since)
        keepNow()
        // Sites forget the same time, otherwise clearing would be only half of it.
        Task { await setup.store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: since) }
    }

    /// Links and texts that other apps have given.
    public func received(_ url: URL) {
        if url.scheme == "fnq" {
            // Anybody may call this address, so it does one thing only: it opens a page of the web.
            guard url.host() == "open", let to = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "url" })?.value.flatMap(URL.init(string:)), Address.isWeb(to) else { return }
            open(to)
        } else if Address.isWeb(url) { open(url) }
    }
    public func fetchGifts() async {
        guard let fnq, let door = openDoor() else { return }
        var count = 0
        await door.fetch { gift in
            let folder = self.folder(gift.folder)?.id
            if Address.isWeb(URL(string: gift.url)), let folder, gift.text.isEmpty { try await fnq.addSite(Site(title: gift.title, url: gift.url), to: folder) }
            else if gift.text.isEmpty, Address.isWeb(URL(string: gift.url)) { try await fnq.putAway([Site(title: gift.title, url: gift.url)]) }
            else {
                let source = Address.isWeb(URL(string: gift.url)) ? Source(url: gift.url, title: gift.title.isEmpty ? gift.url : gift.title, quote: gift.text) : nil
                try await fnq.addCard(on: folder, title: source == nil ? "" : gift.title, body: source == nil ? gift.text : "", source: source)
            }
            count += 1
        }
        if count > 0 { await refresh(); tellCards(); say(words.count("sharedInto", count)) }
    }
    private func openDoor() -> Door? { if door == nil { door = try? setup.door?() }; return door }
    private func tellDoor() throws {
        try openDoor()?.tell(folders.map { f in
            let sign = if case .emoji(let text)? = f.look?.avatar { text } else { "" }
            return Door.Room(id: f.id, name: f.name, sign: sign, depth: depth(f))
        })
    }
    /// Opens a backup in the place of the present data.
    func takeCopy(from place: CopyPlace, name: String, code: String) async throws {
        // An exchange with the data that is in use now would end in nothing.
        await exchange.end()
        let opening = opening
        let opened = try await Task.detached { try place.reach(all: true) { try opening.take(snapshot: $0.appending(path: name), parts: $0, code: code).0 } }.value
        close(tabs.all.map(\.id))
        pictures = [:]
        take(opened)
        problem = nil
        trail.go(.home)
        await refresh()
        await exchange.load()
        answerLink()
        say(words("copyDone"))
    }
}

extension Avatar { var file: (String, Int)? { if case .picture(let file, _, let bytes) = self { (file, bytes) } else { nil } } }
extension Cover { var file: (String, Int)? { if case .picture(let file, _, let bytes) = self { (file, bytes) } else { nil } } }
extension WebView {
    func name(_ words: Words) {
        #if os(iOS)
        self.words = words
        #endif
    }
}

extension Hub: WebHost {
    public func pageChanged(_ page: SitePage) {
        guard let tab = tabs[page.id], let url = page.url?.absoluteString, tab.url != url || tab.title != page.title else { return }
        tabs.shows(page.id, url: url, title: page.title)
        if !page.isPrivate {
            if !page.isLoading { history.name(url, page.title) }
            keep()
        }
    }
    public func pageVisited(_ page: SitePage) {
        guard !page.isPrivate, let url = page.view.url else { return }
        history.add(url.absoluteString, title: page.title)
        keep()
    }
    public func pageAsks(_ page: SitePage, _ question: Question) {
        // Only the page in front may ask. Another one gets "no", so that nobody can hide behind a page.
        guard page.id == tabs.current, place == .page(page.id), questions.count < 3 else { question.answer(nil); return }
        questions.append(question)
    }
    public func pageOpens(_ page: SitePage, _ configuration: WKWebViewConfiguration, _ url: URL?) -> WKWebView? {
        let tab = tabs.open(url?.absoluteString ?? "about:blank", from: page.id)
        let new = SitePage(id: tab.id, isPrivate: tab.isPrivate, configuration: configuration, shield: shield)
        new.host = self
        new.view.name(words)
        pages[tab.id] = new
        go(.page(tab.id))
        return new.view
    }
    public func pageCloses(_ page: SitePage) { close([page.id]) }
    public func pageDownloads(_ page: SitePage, _ download: WKDownload) { downloads.take(download, isPrivate: page.isPrivate) }
    public func pageSends(_ text: String, to action: SelectedAction, from page: SitePage) {
        switch action {
        case .board: Task { await toBoard(text, from: page) }
        case .search: open(Address.search(String(text.prefix(500))), from: page.id)
        }
    }
}
