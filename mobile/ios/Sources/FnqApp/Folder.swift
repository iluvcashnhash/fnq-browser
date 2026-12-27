import FnqKit
import SwiftUI

/// The head of a folder, with its color around it.
@MainActor struct Head: View {
    let hub: Hub
    let folder: Folder?
    let title: String
    let more: String
    var icon: String?
    var body: some View {
        let tint = folder?.color.paint ?? .soft
        HStack(spacing: 13) {
            if let icon { Icon(icon, 28).foregroundStyle(Color.ink).frame(width: 54, height: 54).background(Color.raised, in: RoundedRectangle(cornerRadius: 17)) } else { Face(folder: folder, size: 54, picture: hub.picture(of: folder)) }
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.title2.weight(.semibold)).lineLimit(2).accessibilityAddTraits(.isHeader)
                Text(more).font(.footnote).foregroundStyle(Color.soft)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 18).padding(.top, 12).padding(.bottom, 14)
        .background(alignment: .topLeading) {
            RadialGradient(colors: [tint.color.opacity(folder == nil ? 0.12 : 0.34), .clear], center: UnitPoint(x: 0.2, y: 0), startRadius: 0, endRadius: 300)
                .frame(height: 420).padding(.top, -90).allowsHitTesting(false)
        }
    }
}

@MainActor struct TabsScreen: View {
    let hub: Hub
    let folder: Folder?
    let tabs: [Tab]
    let isPrivate: Bool
    var body: some View {
        ScrollView {
            VStack(spacing: 4) {
                Head(hub: hub, folder: folder, title: isPrivate ? hub.words("privateTitle") : folder?.name ?? hub.words("noFolderTabs"), more: tabs.isEmpty && !isPrivate ? hub.words("readList") : hub.words.count("openTabs", tabs.count), icon: isPrivate ? "lock" : nil)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 12)], spacing: 12) {
                    ForEach(tabs) { TabCard(hub: hub, tab: $0, tint: folder?.color.paint ?? .accent) }
                }.padding(.horizontal, 18)
            }.padding(.bottom, 16)
        }
    }
}

@MainActor struct TabCard: View {
    let hub: Hub
    let tab: Tab
    let tint: Paint
    var body: some View {
        let current = hub.tabs.beside(tab).max { $0.used < $1.used }?.id == tab.id
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Text(tab.name).font(.footnote.weight(.medium)).lineLimit(1).frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                    .contentShape(.accessibility, Rectangle()).accessibilityAddTraits(.isButton).accessibilityAction { hub.go(.page(tab.id)) }
                Button { hub.close([tab.id]) } label: { Icon("close", 15).foregroundStyle(Color.soft).frame(width: 44, height: 40) }.buttonStyle(Press()).accessibilityLabel(hub.words("closeTab", tab.name))
            }.padding(.leading, 11)
            Color.raised
                .overlay(alignment: .top) {
                    if let thumb = hub.thumbs[tab.id] { Image(platform: thumb).resizable().scaledToFill() } else {
                        Text(Address.shown(URL(string: tab.url)).prefix(1).uppercased()).font(.largeTitle.weight(.semibold)).foregroundStyle(Color.soft.opacity(0.6)).frame(maxHeight: .infinity)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 10)).padding([.horizontal, .bottom], 9)
                .accessibilityHidden(true)
        }
        .frame(height: 196)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 17))
        .overlay { RoundedRectangle(cornerRadius: 17).stroke(current ? tint.color : .line) }
        .contentShape(Rectangle())
        .onTapGesture { hub.go(.page(tab.id)) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("tab-card")
        .contextMenu {
            if !tab.isPrivate {
                Button(hub.words("moveTab")) { hub.sheet = .move(tab.id) }
                Button(hub.words("pageToFolder")) { hub.sheet = .save(Site(title: tab.name, url: tab.url), tab: tab.id) }
            }
            Button(hub.words("copyAddress")) { copyToClipboard(tab.url, isPrivate: tab.isPrivate) }
        }
    }
}

/// From a private tab the address stays on this phone and is forgotten soon.
@MainActor func copyToClipboard(_ text: String, isPrivate: Bool = false) {
    #if os(iOS)
    UIPasteboard.general.setItems([["public.utf8-plain-text": text]], options: isPrivate ? [.localOnly: true, .expirationDate: Date.now + 300] : [:])
    #endif
}

@MainActor struct FolderScreen: View {
    let hub: Hub
    let folder: Folder
    @State private var whole: Set<String> = []
    @Environment(\.dynamicTypeSize) private var size
    private static let few = 5
    /// The folder's own board has the folder's id and no name.
    private struct Named: Identifiable { let id: String; let name: String }

    var body: some View {
        let words = hub.words
        let tabs = hub.tabs(in: folder), inside = hub.folders.filter { $0.parent == folder.id }, own = hub.boards.boards.filter { $0.folder == folder.id }, marks = hub.shelf[folder.id] ?? []
        let books = folder.items.compactMap { item -> (Item, Double?)? in if case .book(let id) = item.target { (item, hub.books.first { $0.id == id }?.done) } else { nil } }
        let far = folder.items.filter { if case .computer = $0.target { true } else { false } } 
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Head(hub: hub, folder: folder, title: folder.name, more: hub.folder(folder.parent).map { words("insideOf", $0.name) } ?? hub.sum(of: folder)).padding(.bottom, -12)
                section("foldersTitle", inside) { f in
                    row(f.name, more: hub.sum(of: f)) { Face(folder: f, size: 30, picture: hub.picture(of: f)) } run: { hub.go(.folder(f.id)) }
                }
                section("tabsTitle", tabs) { tab in
                    row(tab.name, dot: tab.isOpen, quiet: !tab.isOpen, more: { if case .window(_, let sites) = tab { words.count("tabs", sites.count) } else { nil } }()) { letter(tab.name) } run: { open(tab) }
                        .contextMenu { menu(tab) }
                }
                section("boardsTitle", [Named(id: folder.id, name: words("folderBoardName"))] + own.map { Named(id: $0.id, name: $0.name) }) { board in
                    row(board.name, more: words.count("cardsCount", hub.boards.counts[board.id] ?? 0)) { face("board") } run: { hub.go(.board(board.id)) }
                }
                section("booksTitle", books.map(\.0)) { item in
                    let done = books.first { $0.0.id == item.id }?.1
                    row(item.title, quiet: true, more: done.map { $0.formatted(.percent.precision(.fractionLength(0)).locale(Locale(identifier: words.language))) } ?? words("onComputer")) { face("book") } run: { hub.failed(Failure("only_computer")) }
                }
                section("bookmarksTitle", marks) { mark in
                    row(mark.title, more: mark.what.url == nil ? words("onComputer") : nil) { letter(mark.title) } run: {
                        if let url = mark.what.url.flatMap(URL.init(string:)), Address.isWeb(url) { hub.open(url, folder: folder.id) } else { hub.failed(Failure("only_computer")) }
                    }
                    .contextMenu {
                        if let url = mark.what.url { Button(words("copyAddress")) { copyToClipboard(url) } }
                        Button(words("removeIt"), role: .destructive) { Task { if await hub.act({ try await $0.removeFromShelf([mark.id]) }) { hub.say(words("removed", mark.title), words("undo")) { Task { await hub.act { try await $0.restoreToShelf([mark.id]) } } } } } }
                    }
                }
                section("onComputer", far) { item in row(item.title, quiet: true) { face("window") } run: { hub.failed(Failure("only_computer")) } }
            }
            .padding(.bottom, 20)
        }
    }

    /* parts */

    @ViewBuilder private func section<T: Identifiable, Row: View>(_ title: String, _ list: [T], @ViewBuilder row: @escaping (T) -> Row) -> some View {
        if !list.isEmpty {
            let all = whole.contains(title)
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(hub.words(title)).accessibilityAddTraits(.isHeader)
                    Spacer()
                    if list.count > Self.few { Button(all ? hub.words("less") : hub.words("allOf", "\(list.count)")) { if all { whole.remove(title) } else { whole.insert(title) } }.frame(minHeight: 32) }
                }.font(.footnote.weight(.semibold)).foregroundStyle(Color.soft)
                VStack(spacing: 0) {
                    ForEach(Array((all ? list : Array(list.prefix(Self.few))).enumerated()), id: \.element.id) { at, thing in
                        if at > 0 { Color(.sRGB, red: 0x1d / 255.0, green: 0x23 / 255.0, blue: 0x41 / 255.0).frame(height: 1) }
                        row(thing)
                    }
                }
            }.padding(.horizontal, 18)
        }
    }
    private func row(_ title: String, dot: Bool = false, quiet: Bool = false, more: String? = nil, @ViewBuilder face: () -> some View, run: @escaping () -> Void) -> some View {
        let face = face()
        return Button(action: run) {
            HStack(spacing: 12) {
                face
                if dot { Circle().fill(folder.color.paint.color).frame(width: 7, height: 7).padding(.trailing, -4) }
                Text(title).font(.subheadline.weight(.medium)).lineLimit(size.isAccessibilitySize ? 3 : 1).foregroundStyle(quiet ? Color.soft : .ink).frame(maxWidth: .infinity, alignment: .leading)
                if let more { Text(more).font(.footnote).foregroundStyle(Color.soft).lineLimit(1) }
            }.frame(minHeight: 50)
        }.buttonStyle(Press()).accessibilityElement(children: .combine)
    }
    private func letter(_ name: String) -> some View { Text(name.first(where: \.isLetter).map { String($0).uppercased() } ?? "•").font(.footnote.weight(.bold)).frame(width: 30, height: 30).background(Color.raised, in: RoundedRectangle(cornerRadius: 9)).accessibilityHidden(true) }
    private func face(_ icon: String) -> some View { Icon(icon, 19).foregroundStyle(Color.soft).frame(width: 30, height: 30).background(Color.raised, in: RoundedRectangle(cornerRadius: 9)) }

    private func open(_ tab: Hub.FolderTab) {
        switch tab {
        case .open(let t, _): hub.go(.page(t.id))
        case .saved(let item, let url): if let url = URL(string: url) { hub.open(url, title: item.title, folder: folder.id) }
        case .window(_, let sites):
            for site in sites.dropFirst().reversed() { if let url = URL(string: site.url), Address.isWeb(url) { hub.open(url, title: site.title, folder: folder.id, behind: true) } }
            if let url = sites.first.flatMap({ URL(string: $0.url) }) { hub.open(url, folder: folder.id) }
        }
    }
    @ViewBuilder private func menu(_ tab: Hub.FolderTab) -> some View {
        let words = hub.words
        switch tab {
        case .open(let t, let saved):
            if saved == nil { Button(words("save")) { Task { await hub.save(Site(title: t.name, url: t.url), to: folder, bookmark: false) } } }
            Button(words("moveTab")) { hub.sheet = .move(t.id) }
            Button(words("closeTab", t.name)) { hub.close([t.id]) }
            if let saved { remove(saved) }
        case .saved(let item, let url):
            Button(words("copyAddress")) { copyToClipboard(url) }
            remove(item)
        case .window(let item, _): remove(item)
        }
    }
    private func remove(_ item: Item) -> some View {
        Button(hub.words("removeIt"), role: .destructive) {
            Task { if await hub.act({ try await $0.remove(item: item.id, from: folder.id) }) { hub.say(hub.words("removed", item.title), hub.words("undo")) { Task { await hub.act { try await $0.restore(item: item.id, to: folder.id) } } } } }
        }
    }
}
