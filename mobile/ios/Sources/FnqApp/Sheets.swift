import FnqKit
import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import QuickLook
#endif

/// Everything that comes from below over a screen.
@MainActor struct SheetView: View {
    let hub: Hub
    let sheet: Sheet
    var body: some View {
        Group {
            switch sheet {
            case .more: MoreSheet(hub: hub)
            case .save(let site, let tab): SaveSheet(hub: hub, site: site, tab: tab)
            case .move(let tab): MoveSheet(hub: hub, tab: tab)
            case .history: HistorySheet(hub: hub)
            case .downloads: DownloadsSheet(hub: hub)
            case .putAway: PutAwaySheet(hub: hub)
            case .blocking: BlockingSheet(hub: hub)
            case .card(let card): CardSheet(hub: hub, card: card)
            case .folder(let folder, let parent, let then): FolderSheet(hub: hub, folder: folder, parent: parent, then: then)
            case .boards: BoardsSheet(hub: hub)
            case .copies: CopiesSheet(hub: hub)
            case .scan: ScanSheet(hub: hub)
            }
        }
        .foregroundStyle(Color.ink).tint(.accent).preferredColorScheme(.dark)
        .environment(\.locale, Locale(identifier: hub.words.language))
        .presentationBackground(Color.surface).presentationDragIndicator(.visible)
        .presentationDetents(sheet.isLow ? [.medium, .large] : [.large])
    }
}
extension Sheet { var isLow: Bool { switch self { case .more, .blocking, .save, .move, .boards: true; default: false } } }

/// The head and the scrolling body that all sheets have.
@MainActor struct Panel<Content: View, Extra: View>: View {
    let hub: Hub
    let title: String
    @ViewBuilder var extra: Extra
    @ViewBuilder var content: Content
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 4) {
                Text(title).font(.title3.weight(.semibold)).lineLimit(2).accessibilityAddTraits(.isHeader)
                Spacer()
                extra
                Button { hub.sheet = nil } label: { Icon("close", 20).foregroundStyle(Color.soft).frame(width: 44, height: 44) }.buttonStyle(Press()).accessibilityLabel(hub.words("close")).accessibilityIdentifier("close-sheet")
            }.padding(.leading, 20).padding(.trailing, 8).padding(.top, 14)
            content
        }.frame(maxHeight: .infinity, alignment: .top)
    }
}
extension Panel where Extra == EmptyView { init(hub: Hub, title: String, @ViewBuilder content: () -> Content) { self.init(hub: hub, title: title, extra: { EmptyView() }, content: content) } }

/// A line of a sheet: a sign, a name, and what else there is to say.
@MainActor struct Line<Face: View>: View {
    let title: String
    var more: String?
    var danger = false
    @ViewBuilder var face: Face
    let run: () -> Void
    var body: some View {
        Button(action: run) {
            HStack(spacing: 13) {
                face
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.body).lineLimit(2).foregroundStyle(danger ? Paint.danger.color : .ink)
                    if let more, !more.isEmpty { Text(more).font(.footnote).foregroundStyle(Color.soft).lineLimit(1) }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }.padding(.horizontal, 20).frame(minHeight: 50)
        }.buttonStyle(Press()).accessibilityElement(children: .combine)
    }
}
extension Line where Face == AnyView {
    init(_ icon: String, _ title: String, more: String? = nil, danger: Bool = false, run: @escaping () -> Void) {
        self.init(title: title, more: more, danger: danger, face: { AnyView(Icon(icon).foregroundStyle(danger ? Paint.danger.color : .soft).frame(width: 30)) }, run: run)
    }
}
struct Between: View { var body: some View { Color.line.frame(height: 1).padding(.vertical, 6).padding(.horizontal, 20).accessibilityHidden(true) } }

/* ---------- more ---------- */

@MainActor struct MoreSheet: View {
    let hub: Hub
    var body: some View {
        let words = hub.words
        Panel(hub: hub, title: words("moreKey")) {
            ScrollView {
                VStack(spacing: 0) {
                    switch hub.place {
                    case .page: if let page = hub.page, let tab = hub.tabs.now { about(page, tab); Between() }
                    case .folder(let id): if let folder = hub.folder(id) { about(folder); Between() }
                    default: Line("plus", words("newFolder")) { hub.sheet = .folder(nil, parent: nil) }.accessibilityIdentifier("make-folder"); Between()
                    }
                    Line("lock", words("newPrivateTab")) { hub.sheet = nil; hub.go(.privates); hub.startTyping() }
                    Line("history", words("historyTitle")) { hub.sheet = .history }.accessibilityIdentifier("open-history")
                    Line("down", words("downloadsTitle")) { hub.sheet = .downloads }.accessibilityIdentifier("open-downloads")
                    Line("archive", words("putAwayTitle")) { hub.sheet = .putAway }
                    Line("link", words(hub.exchange.computers.isEmpty ? "connectComputer" : "computerKey"), more: hub.exchange.line) { hub.sheet = nil; hub.go(.link) }.accessibilityIdentifier("open-link")
                }.padding(.vertical, 6)
            }
        }
    }
    @ViewBuilder private func about(_ page: SitePage, _ tab: Tab) -> some View {
        let words = hub.words
        if page.canGoForward { Line("right", words("forward")) { hub.sheet = nil; page.goForward() } }
        Line("repeat", words("reload")) { hub.sheet = nil; page.reload() }
        Line("search", words("findInPage")) { hub.sheet = nil; page.find() }.accessibilityIdentifier("find")
        if let url = page.url, Address.isWeb(url) {
            if !tab.isPrivate {
                Line("folder", words("pageToFolder")) { hub.sheet = .save(Site(title: tab.name, url: url.absoluteString), tab: tab.id) }.accessibilityIdentifier("save-page")
                Line("folder", words("moveTab")) { hub.sheet = .move(tab.id) }
            }
            ShareLink(item: url) {
                HStack(spacing: 13) { Icon("export").foregroundStyle(Color.soft).frame(width: 30); Text(words("share")).font(.body).frame(maxWidth: .infinity, alignment: .leading) }.padding(.horizontal, 20).frame(minHeight: 50)
            }.buttonStyle(Press()).accessibilityIdentifier("share-page")
        }
    }
    @ViewBuilder private func about(_ folder: Folder) -> some View {
        let words = hub.words
        Line("pen", words("editFolder")) { hub.sheet = .folder(folder, parent: folder.parent) }.accessibilityIdentifier("edit-folder")
        Line("plus", words("newFolderIn")) { hub.sheet = .folder(nil, parent: folder.id) }
        if !hub.tabs.of(folder.id).isEmpty { Line("archive", words("putAwayAll")) { hub.sheet = nil; Task { await hub.putAway(folder.id) } } }
    }
}

/* ---------- into a folder ---------- */

@MainActor struct FolderList: View {
    let hub: Hub
    var none = false
    let pick: (Folder?) -> Void
    var body: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                if none { Line(title: hub.words("noFolderTabs"), face: { Face(folder: nil, size: 30) }) { pick(nil) } }
                ForEach(hub.folders) { folder in
                    Line(title: folder.name, face: { FnqApp.Face(folder: folder, size: 30, picture: hub.picture(of: folder)) }) { pick(folder) }.padding(.leading, Double(min(hub.depth(folder), 4)) * 22)
                }
            }.padding(.vertical, 6)
        }
    }
}
@MainActor struct SaveSheet: View {
    let hub: Hub
    let site: Site
    let tab: String?
    @State private var asBookmark = false
    var body: some View {
        Panel(hub: hub, title: hub.words("pageToFolder")) {
            Picker("", selection: $asBookmark) { Text(hub.words("asTab")).tag(false); Text(hub.words("asBookmark")).tag(true) }.pickerStyle(.segmented).padding(.horizontal, 20).padding(.vertical, 8)
            FolderList(hub: hub) { folder in
                guard let folder else { return }
                hub.sheet = nil
                Task { await hub.save(site, to: folder, bookmark: asBookmark) }
            }
            Line("plus", hub.words("newFolder")) { hub.sheet = .folder(nil, parent: nil, then: .save(site, tab: tab)) }.padding(.bottom, 8)
        }
    }
}
@MainActor struct MoveSheet: View {
    let hub: Hub
    let tab: String
    var body: some View {
        Panel(hub: hub, title: hub.words("moveTab")) {
            FolderList(hub: hub, none: true) { folder in
                hub.sheet = nil
                hub.move(tab: tab, to: folder?.id)
                hub.say(hub.words("movedTo", folder?.name ?? hub.words("noFolderTabs")))
            }
        }
    }
}

/* ---------- lists ---------- */

@MainActor struct Empty: View {
    let text: String
    var body: some View { Text(text).font(.subheadline).foregroundStyle(Color.soft).multilineTextAlignment(.center).padding(.horizontal, 32).padding(.top, 60).frame(maxWidth: .infinity) }
}
@MainActor struct HistorySheet: View {
    let hub: Hub
    @State private var text = ""
    var body: some View {
        let words = hub.words, found = hub.history.find(text)
        Panel(hub: hub, title: words("historyTitle"), extra: {
            if !hub.history.visits.isEmpty {
                Menu {
                    Button(words("lastHour"), role: .destructive) { hub.clearHistory(since: .now - 3600) }
                    Button(words("wholeHistory"), role: .destructive) { hub.clearHistory(since: .distantPast) }
                } label: { Icon("trash", 20).foregroundStyle(Color.soft).frame(width: 44, height: 44) }.accessibilityLabel(words("clearHistory"))
            }
        }) {
            if hub.history.visits.isEmpty { Empty(text: words("historyEmpty")) } else {
                TextField(words("searchHistory"), text: $text).textFieldStyle(.plain).autocorrectionDisabled().padding(.horizontal, 14).frame(minHeight: 44).background(Color.raised, in: RoundedRectangle(cornerRadius: 14)).padding(.horizontal, 20).padding(.vertical, 8).accessibilityIdentifier("history-search")
                if found.isEmpty { Empty(text: words("nothingFound")) }
                let days = Dictionary(grouping: found) { Calendar.current.startOfDay(for: $0.when) }.sorted { $0.key > $1.key }
                List {
                    ForEach(days, id: \.key) { day, visits in
                        Section(Self.name(day, words.language)) {
                            ForEach(visits) { visit in
                                Line("page", visit.title.isEmpty ? Address.shown(URL(string: visit.url)) : visit.title, more: "\(visit.when.formatted(date: .omitted, time: .shortened))  \(Address.shown(URL(string: visit.url)))") { hub.sheet = nil; if let url = URL(string: visit.url) { hub.open(url, folder: hub.here) } }
                                    .plainRow().swipeActions { Button(words("removeIt"), role: .destructive) { hub.forget(Set(hub.history.visits.filter { $0.url == visit.url }.map(\.id))) } }
                            }
                        }
                    }
                }.listStyle(.plain).scrollContentBackground(.hidden)
            }
        }
    }
    static func name(_ day: Date, _ language: String) -> String {
        let f = DateFormatter()
        (f.locale, f.dateStyle, f.timeStyle, f.doesRelativeDateFormatting) = (Locale(identifier: language), .long, .none, true)
        return f.string(from: day)
    }
}
extension View { func plainRow() -> some View { listRowInsets(EdgeInsets()).listRowBackground(Color.clear).listRowSeparatorTint(.line) } }

@MainActor struct DownloadsSheet: View {
    let hub: Hub
    @State private var shown: URL?
    var body: some View {
        let words = hub.words, downloads = hub.downloads
        Panel(hub: hub, title: words("downloadsTitle")) {
            if downloads.files.isEmpty, downloads.loading.isEmpty { Empty(text: words("downloadsEmpty")) } else {
                List {
                    ForEach(downloads.loading) { file in
                        HStack(spacing: 13) { ProgressView().frame(width: 30); Text(file.name).lineLimit(1) }.padding(.horizontal, 20).frame(minHeight: 50).plainRow()
                    }
                    ForEach(downloads.files) { file in
                        HStack(spacing: 0) {
                            Line("page", file.url.lastPathComponent, more: "\(file.bytes.formatted(.byteCount(style: .file).locale(Locale(identifier: words.language))))  \(HistorySheet.name(file.when, words.language))") { shown = file.url }
                            ShareLink(item: file.url) { Icon("export", 20).foregroundStyle(Color.soft).frame(width: 44, height: 44) }.buttonStyle(Press()).accessibilityLabel(words("share")).padding(.trailing, 8)
                        }.plainRow().swipeActions { Button(words("removeIt"), role: .destructive) { downloads.remove(file) } }
                    }
                }.listStyle(.plain).scrollContentBackground(.hidden)
            }
        }
        .onAppear { downloads.read() }
        #if os(iOS)
        .quickLookPreview($shown)
        #endif
    }
}
@MainActor struct PutAwaySheet: View {
    let hub: Hub
    @State private var tabs: [Archived]?
    var body: some View {
        let words = hub.words
        Panel(hub: hub, title: words("putAwayTitle")) {
            if tabs?.isEmpty == true { Empty(text: words("putAwayEmpty")) } else {
                List {
                    ForEach(tabs ?? []) { tab in
                        // A tab that is taken back is no longer put away, as on the computer.
                        Line("archive", tab.title.isEmpty ? tab.url : tab.title, more: Address.shown(URL(string: tab.url))) {
                            guard let url = URL(string: tab.url), Address.isWeb(url) else { return hub.failed(Failure("only_computer")) }
                            hub.sheet = nil
                            hub.open(url, folder: hub.here)
                            Task { await hub.act { try await $0.forget(archived: tab.id) } }
                        }.plainRow().swipeActions { Button(words("removeIt"), role: .destructive) { Task { if await hub.act({ try await $0.forget(archived: tab.id) }) { await read() } } } }
                    }
                }.listStyle(.plain).scrollContentBackground(.hidden)
            }
        }.task { await read() }
    }
    private func read() async { do { tabs = try await hub.fnq?.putAway() } catch { hub.failed(error) } }
}

/* ---------- blocking ---------- */

@MainActor struct BlockingSheet: View {
    let hub: Hub
    var body: some View {
        let words = hub.words, page = hub.page, host = page?.url?.host()
        Panel(hub: hub, title: words("blockingTitle")) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    switch hub.shield.phase {
                    case .preparing: Text(words("blockingPreparing"))
                    case .failed: Text(words("blockingFailed"))
                    case .on:
                        Text(words("blockingOn"))
                        if let page, !hub.shield.isOff(host) {
                            Text(words.count("blockedCount", page.blocked)).font(.title2.weight(.semibold)).accessibilityIdentifier("blocked-count")
                            Text(words("blockingCount")).foregroundStyle(Color.soft)
                        }
                        if let host {
                            Toggle(isOn: Binding(get: { hub.shield.isOff(host) }, set: { hub.turnShield(host, off: $0) })) {
                                VStack(alignment: .leading) { Text(words("blockingOffHere")); Text(host).font(.footnote).foregroundStyle(Color.soft) }
                            }.frame(minHeight: 50)
                        }
                    }
                    Text(words("listsBy")).font(.footnote).foregroundStyle(Color.soft).padding(.top, 8)
                }.font(.subheadline).padding(.horizontal, 20).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

/* ---------- writing ---------- */

@MainActor struct CardSheet: View {
    let hub: Hub
    let card: Card
    @State private var title: String
    @State private var text: String
    @State private var gone = false
    init(hub: Hub, card: Card) { (self.hub, self.card) = (hub, card); _title = State(initialValue: card.title); _text = State(initialValue: card.body) }
    var body: some View {
        let words = hub.words
        Panel(hub: hub, title: hub.wholeName(ofBoard: card.folder), extra: {
            Button { gone = true; hub.sheet = nil; Task { await hub.trash(card) } } label: { Icon("trash", 20).foregroundStyle(Color.soft).frame(width: 44, height: 44) }.buttonStyle(Press()).accessibilityLabel(words("removeIt"))
        }) {
            VStack(alignment: .leading, spacing: 6) {
                TextField(words("noteTitle"), text: $title, axis: .vertical).textFieldStyle(.plain).font(.title3.weight(.semibold)).padding(.horizontal, 5).accessibilityIdentifier("card-title")
                TextEditor(text: $text).font(.body).scrollContentBackground(.hidden).accessibilityLabel(words("noteText")).accessibilityIdentifier("card-text")
                if let source = card.source, !source.quote.isEmpty { ScrollView { Text(source.quote).font(.subheadline).foregroundStyle(Color.soft).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }.frame(maxHeight: 160) }
            }.padding(.horizontal, 15).padding(.bottom, 12)
        }
        // However it is closed, what was written stays.
        .onDisappear { if !gone { let (title, text) = (title, text); Task { await hub.save(card, title: title, body: text) } } }
    }
}

@MainActor struct FolderSheet: View {
    let hub: Hub
    let folder: Folder?
    let parent: String?
    /// What to go back to when the folder is made.
    let then: Sheet?
    @State private var name: String
    @State private var color: Tint
    @State private var sign: String
    @State private var asks = false
    private static let signs = ["📐", "🪐", "🧳", "🍲", "📚", "🎬", "🎵", "💼", "🏠", "🌱", "💡", "🧪", "🎨", "✈️", "🛒", "⚽️", "💊", "💰", "🐈", "❤️"]
    init(hub: Hub, folder: Folder?, parent: String?, then: Sheet?) {
        (self.hub, self.folder, self.parent, self.then) = (hub, folder, parent, then)
        _name = State(initialValue: folder?.name ?? "")
        _color = State(initialValue: folder?.color ?? Tint.allCases[hub.folders.count % Tint.allCases.count])
        _sign = State(initialValue: folder?.look?.avatar?.emoji ?? "")
    }
    var body: some View {
        let words = hub.words
        Panel(hub: hub, title: folder == nil ? words(parent == nil ? "newFolder" : "newFolderIn") : words("editFolder")) {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    TextField(words("folderName"), text: $name).textFieldStyle(.plain).font(.title3).padding(.horizontal, 14).frame(minHeight: 50).background(Color.raised, in: RoundedRectangle(cornerRadius: 14)).accessibilityIdentifier("folder-name")
                    Text(words("sign")).font(.footnote.weight(.semibold)).foregroundStyle(Color.soft)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 46), spacing: 6)], spacing: 6) {
                        ForEach(Self.signs, id: \.self) { one in
                            Button { sign = sign == one ? "" : one } label: { Text(one).font(.system(size: 25)).frame(width: 46, height: 46).background(sign == one ? Color.raised : .clear, in: RoundedRectangle(cornerRadius: 12)).overlay { if sign == one { RoundedRectangle(cornerRadius: 12).stroke(Color.accent, lineWidth: 2) } } }
                                .buttonStyle(Press()).accessibilityAddTraits(sign == one ? .isSelected : [])
                        }
                    }
                    TextField(words("signOther"), text: $sign).textFieldStyle(.plain).padding(.horizontal, 14).frame(minHeight: 44).background(Color.raised, in: RoundedRectangle(cornerRadius: 14))
                        .onChange(of: sign) { if let last = sign.last(where: \.isPicture) { if sign != String(last) { sign = String(last) } } else if !sign.isEmpty { sign = "" } }
                    Text(words("color")).font(.footnote.weight(.semibold)).foregroundStyle(Color.soft)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 46), spacing: 6)], spacing: 6) {
                        ForEach(Tint.allCases, id: \.self) { one in
                            Button { color = one } label: { Circle().fill(one.paint.color).frame(width: 28, height: 28).padding(5).overlay { if color == one { Circle().stroke(Color.ink, lineWidth: 2) } }.frame(width: 46, height: 46) }
                                .buttonStyle(Press()).accessibilityLabel(words("color\(one.rawValue.capitalized)")).accessibilityAddTraits(color == one ? .isSelected : [])
                        }
                    }
                    Button(words("save")) { Task { await save() } }.buttonStyle(Wide(main: true)).disabled(clean.isEmpty).opacity(clean.isEmpty ? 0.5 : 1).accessibilityIdentifier("save-folder")
                    if let folder {
                        Button(words("deleteFolder")) { asks = true }.foregroundStyle(Paint.danger.color).frame(maxWidth: .infinity, minHeight: 44)
                            .alert(words("deleteNamed", folder.name), isPresented: $asks) {
                                Button(words("deleteFolder"), role: .destructive) { hub.sheet = nil; Task { await hub.removeFolder(folder) } }
                                Button(words("cancel"), role: .cancel) {}
                            } message: { Text(words("deleteFolderNote")) }
                    }
                }.padding(.horizontal, 20).padding(.vertical, 12)
            }
        }
    }
    private var clean: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private func save() async {
        let (name, color, sign) = (clean, color, sign)
        let done = await hub.act { fnq in
            let one = if let folder { folder } else { try await fnq.addFolder(name, in: parent) }
            if one.name != name || one.color != color { try await fnq.change(folder: one.id, name: name, color: color) }
            if (one.look?.avatar?.emoji ?? "") != sign { try await fnq.setSign(sign.isEmpty ? nil : sign, of: one) }
        }
        if done { hub.sheet = then }
    }
}
extension Avatar { var emoji: String? { if case .emoji(let text) = self { text } else { nil } } }
extension Character { var isPicture: Bool { unicodeScalars.first.map { $0.properties.isEmojiPresentation || ($0.properties.isEmoji && unicodeScalars.count > 1) } ?? false } }

@MainActor struct BoardsSheet: View {
    let hub: Hub
    @State private var name = ""
    var body: some View {
        let words = hub.words
        Panel(hub: hub, title: words("chooseBoard")) {
            ScrollView {
                LazyVStack(spacing: 0) {
                    line(nil, face: AnyView(Icon("board").foregroundStyle(Color.soft).frame(width: 30)))
                    ForEach(hub.boards.boards.filter { $0.folder == nil }) { line($0.id, face: AnyView(Icon("board").foregroundStyle($0.color.paint.color).frame(width: 30))) }
                    ForEach(hub.folders) { folder in
                        line(folder.id, face: AnyView(Face(folder: folder, size: 30, picture: hub.picture(of: folder))))
                        ForEach(hub.boards.boards.filter { $0.folder == folder.id }) { line($0.id, face: AnyView(Icon("board").foregroundStyle($0.color.paint.color).frame(width: 30))).padding(.leading, 22) }
                    }
                    HStack(spacing: 13) {
                        Icon("plus").foregroundStyle(Color.soft).frame(width: 30)
                        TextField(words("newBoard"), text: $name).textFieldStyle(.plain).onSubmit { add() }.submitLabel(.done).accessibilityIdentifier("new-board")
                    }.padding(.horizontal, 20).frame(minHeight: 50)
                }.padding(.vertical, 6)
            }
        }
    }
    private func line(_ id: String?, face: AnyView) -> some View {
        Line(title: hub.wholeName(ofBoard: id), more: hub.words.count("cardsCount", hub.boards.counts[id ?? ""] ?? 0), face: { face }) { hub.sheet = nil; hub.show(board: id) }
    }
    private func add() {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        Task {
            var made: Board?
            if await hub.act({ made = try await $0.addBoard(name, in: hub.folder(hub.here)?.id) }), let made { hub.sheet = nil; hub.show(board: made.id) }
        }
    }
}

/* ---------- a backup of the computer ---------- */

@MainActor struct CopiesSheet: View {
    let hub: Hub
    @State private var chooses = false
    @State private var place: CopyPlace?
    @State private var copies: [Copy]?
    @State private var picked: String?
    @State private var code = ""
    @State private var works = false
    @State private var trouble: String?
    var body: some View {
        let words = hub.words
        Panel(hub: hub, title: words("openCopy")) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text(words("copyHow")).foregroundStyle(Color.soft)
                    Button(words("chooseCopy")) { chooses = true }.buttonStyle(Wide(main: copies == nil)).accessibilityIdentifier("choose-copy")
                    if copies?.isEmpty == true { Text(words("copyNone")) }
                    ForEach(copies ?? []) { copy in
                        Button { picked = copy.name } label: {
                            HStack { Text(copy.made.formatted(date: .long, time: .shortened)); Spacer(); if picked == copy.name { Icon("check").foregroundStyle(Color.accent) } }.padding(.horizontal, 14).frame(minHeight: 48).background(Color.raised, in: RoundedRectangle(cornerRadius: 14))
                        }.buttonStyle(Press()).accessibilityAddTraits(picked == copy.name ? .isSelected : [])
                    }
                    if let picked, let place {
                        TextField(words("copyCode"), text: $code, axis: .vertical).textFieldStyle(.plain).autocorrectionDisabled().font(.body.monospaced()).padding(14).background(Color.raised, in: RoundedRectangle(cornerRadius: 14)).accessibilityIdentifier("copy-code")
                            #if os(iOS)
                            .textInputAutocapitalization(.characters)
                            #endif
                        Text(words("copyReplaces")).foregroundStyle(Color.soft)
                        Button { Task { await take(picked, place) } } label: { if works { ProgressView() } else { Text(words("copyTake")) } }.buttonStyle(Wide(main: true)).disabled(works || code.isEmpty)
                    }
                    if let trouble { Text(trouble).foregroundStyle(Paint.danger.color).accessibilityIdentifier("copy-trouble") }
                }.font(.subheadline).padding(.horizontal, 20).padding(.vertical, 8)
            }
        }
        .interactiveDismissDisabled(works)
        .fileImporter(isPresented: $chooses, allowedContentTypes: [.folder]) { result in
            guard case .success(let url) = result else { return }
            Task { await look(in: CopyPlace(url)) }
        }
    }
    private func look(in place: CopyPlace) async {
        (self.place, picked, trouble, copies) = (place, nil, nil, nil)
        let maker = hub.setup.maker
        do {
            let found = try await Task.detached { try place.reach { try maker.copies(dir: $0) } }.value
            copies = found
            picked = found.first?.name
        } catch { trouble = hub.sentence(for: (error as? Failure)?.code ?? "backup_denied") }
    }
    private func take(_ name: String, _ place: CopyPlace) async {
        (works, trouble) = (true, nil)
        do {
            try await hub.takeCopy(from: place, name: name, code: code)
            hub.sheet = nil
        } catch { trouble = hub.sentence(for: (error as? Failure)?.code ?? "other") }
        works = false
    }
}

/// The folder with backups that the person has shown. It may lie in a cloud, so its files are asked for first.
struct CopyPlace: Sendable {
    let url: URL
    init(_ url: URL) { self.url = url }
    func reach<T>(all: Bool = false, _ work: (URL) throws -> T) throws -> T {
        let open = url.startAccessingSecurityScopedResource()
        defer { if open { url.stopAccessingSecurityScopedResource() } }
        // The computer puts them into a folder of this name inside the one that was chosen there.
        let inside = url.appending(path: "fnq Backups")
        let dir = FileManager.default.fileExists(atPath: inside.path) ? inside : url
        if all {
            for file in try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
                var trouble: NSError?
                // iCloud shows a file that is not here yet under another name.
                let name = file.lastPathComponent, away = name.hasPrefix(".") && name.hasSuffix(".icloud")
                let real = away ? dir.appending(path: String(name.dropFirst().dropLast(7))) : file
                if away { try? FileManager.default.startDownloadingUbiquitousItem(at: real) }
                NSFileCoordinator().coordinate(readingItemAt: real, options: .withoutChanges, error: &trouble) { _ in }
                if trouble != nil { throw Failure("backup_missing", name) }
            }
        }
        return try work(dir)
    }
}
