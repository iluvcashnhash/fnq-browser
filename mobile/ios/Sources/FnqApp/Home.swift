import FnqKit
import SwiftUI

@MainActor struct HomeScreen: View {
    let hub: Hub
    @Environment(\.dynamicTypeSize) private var size
    var body: some View {
        GeometryReader { room in
            ScrollView {
                VStack(spacing: 0) {
                    Spacer(minLength: 72)
                    Logo().foregroundStyle(.white).frame(width: 64, height: 64)
                    Text(hub.words("whereTo")).font(.title.weight(.medium)).multilineTextAlignment(.center).padding(.top, 14).accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 56)
                    LazyVGrid(columns: Tiles.columns(large: size.isAccessibilitySize), spacing: 10) {
                        ForEach(hub.folders.filter { $0.parent == nil || hub.folder($0.parent) == nil }) { FolderTile(hub: hub, folder: $0) }
                        if hub.folders.isEmpty { NewTile(hub: hub) }
                    }
                    VStack(spacing: 0) {
                        ForEach(hub.todos.prefix(3)) { todo in
                            Button { Task { await hub.tick(todo) } } label: {
                                HStack(spacing: 10) {
                                    RoundedRectangle(cornerRadius: 6).stroke(lineWidth: 1.75).frame(width: 19, height: 19)
                                    Text(todo.text).font(.subheadline).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                                }.frame(minHeight: 44)
                            }.buttonStyle(Press()).accessibilityHint(hub.words("doneKey"))
                        }
                        if !hub.linkAnswered {
                            HStack(spacing: 10) {
                                Button { hub.go(.link) } label: { HStack(spacing: 10) { Icon("link", 19); Text(hub.words("connectComputer")).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading) }.frame(minHeight: 44) }.buttonStyle(Press()).accessibilityIdentifier("connect")
                                Button { hub.answerLink() } label: { Icon("close", 16).frame(width: 44, height: 44) }.buttonStyle(Press()).accessibilityLabel(hub.words("notNow"))
                            }
                        }
                    }
                    .foregroundStyle(Color.soft).padding(.horizontal, 4).padding(.top, 8)
                    Spacer(minLength: 8).frame(maxHeight: 24)
                }
                .padding(.horizontal, 18)
                .frame(minHeight: room.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .background { SkyView().ignoresSafeArea() }
    }
}
/// Two tiles in a row, or one if the letters are so large that names would not fit.
enum Tiles { static func columns(large: Bool, _ gap: Double = 10) -> [GridItem] { [GridItem(.adaptive(minimum: large ? 280 : 150), spacing: gap)] } }

@MainActor struct FolderTile: View {
    let hub: Hub
    let folder: Folder
    @Environment(\.dynamicTypeSize) private var size
    var body: some View {
        let tint = folder.color.paint
        let (back, edge): (Color, Color) = switch folder.look?.cover {
        case .tint: (tint.mixed(0.2, .bg).color, tint.mixed(0.32, .bg).color)
        case .solid: (tint.color, .clear)
        default: (.bg, .line)
        }
        let solid = folder.look?.cover == .solid
        let photo = (folder.look?.cover.file?.0).flatMap { hub.pictures[$0] }
        Button { hub.go(.folder(folder.id)) } label: {
            VStack(alignment: .leading, spacing: 12) {
                Face(folder: folder, picture: hub.picture(of: folder))
                VStack(alignment: .leading, spacing: 2) {
                    Text(folder.name).font(.subheadline.weight(.medium)).lineLimit(size.isAccessibilitySize ? 3 : 1)
                    Text(hub.sum(of: folder)).font(.footnote).foregroundStyle(solid ? Color.bg.opacity(0.75) : .soft).lineLimit(size.isAccessibilitySize ? 3 : 1).minimumScaleFactor(0.85)
                }
            }
            .foregroundStyle(solid ? Color.bg : .ink)
            .padding(13).frame(maxWidth: .infinity, minHeight: 88, alignment: .leading)
            .background { if let photo { Image(platform: photo).resizable().scaledToFill().overlay(Color.black.opacity(0.45)) } else { back } }
            .clipShape(RoundedRectangle(cornerRadius: 17))
            .overlay { RoundedRectangle(cornerRadius: 17).stroke(edge) }
        }
        .buttonStyle(Press())
        .accessibilityElement(children: .combine)
        .contextMenu {
            Button(hub.words("editFolder")) { hub.sheet = .folder(folder, parent: folder.parent) }
            Button(hub.words("newFolderIn")) { hub.sheet = .folder(nil, parent: folder.id) }
        }
    }
}
@MainActor struct NewTile: View {
    let hub: Hub
    var body: some View {
        Button { hub.sheet = .folder(nil, parent: nil) } label: {
            VStack(alignment: .leading, spacing: 12) { Icon("plus").frame(width: 34, height: 34); Text(hub.words("newFolder")).font(.subheadline.weight(.medium)) }
                .foregroundStyle(Color.soft).padding(13).frame(maxWidth: .infinity, minHeight: 88, alignment: .leading)
                .overlay { RoundedRectangle(cornerRadius: 17).stroke(Color.line, style: StrokeStyle(lineWidth: 1, dash: [5, 5])) }
        }.buttonStyle(Press()).accessibilityIdentifier("new-folder")
    }
}
extension Hub {
    /// Two things at most that lie in a folder.
    func sum(of folder: Folder) -> String {
        let own = boards.boards.filter { $0.folder == folder.id }.count + (boards.counts[folder.id] ?? 0 > 0 ? 1 : 0)
        let read = folder.items.filter { if case .book = $0.target { true } else { false } }.count
        let inside = folders.filter { $0.parent == folder.id }.count
        let all: [(String, Int)] = [("tabs", tabs(in: folder).count), ("bookmarksCount", shelf[folder.id]?.count ?? 0), ("boardsCount", own), ("booksCount", read), ("foldersCount", inside)]
        let some = all.filter { $0.1 > 0 }.prefix(2).map { words.count($0.0, $0.1) }
        return some.isEmpty ? words("emptyFolder") : some.joined(separator: ", ")
    }

    /// The tabs of a folder: those that are open, then saved ones that are not.
    enum FolderTab: Identifiable, Equatable {
        case open(Tab, saved: Item?), saved(Item, url: String), window(Item, [Site])
        var id: String { switch self { case .open(let t, _): t.id; case .saved(let i, _), .window(let i, _): i.id } }
        var name: String { switch self { case .open(let t, _): t.name; case .saved(let i, _), .window(let i, _): i.title } }
        var isOpen: Bool { if case .open = self { true } else { false } }
    }
    func tabs(in folder: Folder) -> [FolderTab] {
        let open = tabs.of(folder.id)
        let saved = folder.items.compactMap { item -> (Item, String)? in if case .site(let url) = item.target { (item, url) } else { nil } }
        return open.map { tab in .open(tab, saved: saved.first { $0.1 == tab.url }?.0) }
            + saved.filter { s in !open.contains { $0.url == s.1 } }.map { .saved($0.0, url: $0.1) }
            + folder.items.compactMap { if case .window(let sites) = $0.target { .window($0, sites) } else { nil } }
    }
}

/// The sky of now. It is drawn anew every minute, and nothing in it moves by itself.
@MainActor struct SkyView: View {
    private static let stars = try? Stars()
    var body: some View {
        TimelineView(.everyMinute) { time in
            Canvas { c, size in
                guard let stars = Self.stars else { return }
                let look = Stars.View(time.date, width: size.width, height: size.height)
                let far = Color(.sRGB, red: 190 / 255, green: 199 / 255, blue: 1)
                for star in stars.stars {
                    guard let p = look(star.way), p.x > -3, p.x < size.width + 3, p.y > -3, p.y < size.height + 3 else { continue }
                    let r = star.radius
                    c.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r)), with: .color(far.opacity(star.alpha * p.light)))
                }
                // The figures next to the star, faintly.
                let near = stars.figures.filter(\.main).compactMap { f in look(f.middle).map { (f, hypot($0.x - size.width / 2, $0.y - size.height * 0.27)) } }.sorted { $0.1 < $1.1 }.prefix(3)
                for (figure, _) in near {
                    for line in figure.lines {
                        let points = line.map { look($0) }
                        for (a, b) in zip(points, points.dropFirst()) {
                            guard let a, let b else { continue }
                            let long = hypot(b.x - a.x, b.y - a.y)
                            guard long > 12, long < size.width / 2 else { continue }
                            let (dx, dy) = ((b.x - a.x) / long * 5, (b.y - a.y) / long * 5)
                            var path = Path()
                            path.move(to: CGPoint(x: a.x + dx, y: a.y + dy)); path.addLine(to: CGPoint(x: b.x - dx, y: b.y - dy))
                            c.stroke(path, with: .color(far.opacity(0.2 * min(a.light, b.light))), lineWidth: 0.8)
                        }
                    }
                }
            }
        }
        .background(Color.bg)
        .accessibilityHidden(true)
    }
}
