import FnqKit
import SwiftUI

@MainActor struct BoardScreen: View {
    let hub: Hub
    let board: String?
    var body: some View {
        let own = hub.board(board), list = hub.asList || own == nil
        ZStack(alignment: .top) {
            if list { CardsList(hub: hub, board: board).padding(.top, 58) } else if let own {
                WebBox(view: own.view).padding(.top, 58).onChange(of: board, initial: true) {
                    var query = board.map { ["folder": $0] } ?? [:]
                    query["card"] = hub.card
                    own.load("board.html", query)
                    hub.card = nil
                }
            }
            HStack {
                Button { hub.sheet = .boards } label: { pill { Icon("board"); Text(hub.name(ofBoard: board)).font(.subheadline.weight(.medium)).lineLimit(1) } }
                    .buttonStyle(Press()).accessibilityLabel("\(hub.words("chooseBoard")), \(hub.wholeName(ofBoard: board))")
                Spacer()
                if own != nil {
                    Button { hub.asList.toggle() } label: { pill { Icon(list ? "board" : "list") } }.buttonStyle(Press()).accessibilityLabel(hub.words(list ? "asCanvas" : "asList")).accessibilityIdentifier("as-list")
                }
            }.padding(.horizontal, 16).padding(.top, 8)
        }
    }
    private func pill(@ViewBuilder _ what: () -> some View) -> some View {
        HStack(spacing: 8, content: what).padding(.horizontal, 14).frame(minHeight: 44).background(Color.raised, in: RoundedRectangle(cornerRadius: 14)).overlay { RoundedRectangle(cornerRadius: 14).stroke(Color.line) }
    }
}

/// The cards of a board under each other: better for reading and writing on a small screen.
@MainActor struct CardsList: View {
    let hub: Hub
    let board: String?
    @State private var cards: [Card]?
    var body: some View {
        ScrollViewReader { reader in ScrollView {
            LazyVStack(spacing: 10) {
                if cards?.isEmpty == true { Text(hub.words("noCards")).font(.subheadline).foregroundStyle(Color.soft).padding(.top, 60) }
                ForEach(cards ?? []) { card in
                    CardRow(hub: hub, card: card)
                        .contextMenu {
                            Button(hub.words("copyText")) { copyToClipboard([card.title, card.body, card.source?.quote ?? ""].filter { !$0.isEmpty }.joined(separator: "\n")) }
                            Button(hub.words("removeIt"), role: .destructive) { Task { await hub.trash(card) } }
                        }
                }
            }.padding(.horizontal, 16).padding(.vertical, 10)
        }
        // The same list again with another card in front.
        .onChange(of: cards?.count, initial: true) { if let card = hub.card, cards?.contains(where: { $0.id == card }) == true { reader.scrollTo(card, anchor: .center); hub.card = nil } }
        }
        .task(id: "\(board ?? "") \(hub.cardsChanged)") {
            // Drawings without words are only on the canvas.
            do { cards = try await hub.fnq?.cards(on: board).filter { $0.art == nil || !$0.body.isEmpty || $0.art?.mime?.hasPrefix("image/") == true }.sorted { ($0.y, $0.x) < ($1.y, $1.x) } } catch { hub.failed(error) }
        }
    }
}

@MainActor struct CardRow: View {
    let hub: Hub
    let card: Card
    @State private var picture: PlatformImage?
    var body: some View {
        let tint = card.color?.paint ?? .init(0x8d8aa5)
        VStack(alignment: .leading, spacing: 6) {
            if let picture { Image(platform: picture).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 10)) }
            if !card.title.isEmpty { Text(card.title).font(.subheadline.weight(.semibold)) }
            if !card.body.isEmpty { Text(Self.readable(card.body)).font(.subheadline) }
            if let source = card.source {
                if !source.quote.isEmpty { Text(source.quote).font(.subheadline).padding(.leading, 10).overlay(alignment: .leading) { Capsule().fill(Color.accent).frame(width: 2.5) } }
                Button { if let url = URL(string: source.url), Address.isWeb(url) { hub.open(url, folder: hub.here) } else { hub.failed(Failure("only_computer")) } } label: {
                    HStack(spacing: 6) { Icon("link", 15); Text(Address.shown(URL(string: source.url)).isEmpty ? source.title : Address.shown(URL(string: source.url))).lineLimit(1) }.font(.footnote).foregroundStyle(Color.soft).frame(minHeight: 32)
                }.buttonStyle(Press()).accessibilityLabel("\(hub.words("openIt")) \(source.title)")
            }
        }
        .padding(13).frame(maxWidth: .infinity, alignment: .leading)
        .background(tint.mixed(0.17, .surface).color, in: RoundedRectangle(cornerRadius: 15))
        .overlay { RoundedRectangle(cornerRadius: 15).stroke(tint.mixed(0.34, .surface).color) }
        .contentShape(Rectangle())
        .onTapGesture { if card.art == nil { hub.sheet = .card(card) } }
        .accessibilityElement(children: .contain).accessibilityIdentifier("card")
        .accessibilityAction(named: hub.words("openIt")) { if card.art == nil { hub.sheet = .card(card) } }
        .task(id: card.id) {
            guard let art = card.art, art.mime?.hasPrefix("image/") == true, let file = art.file, let bytes = art.bytes, bytes < 20 << 20 else { return }
            if let data = try? await hub.fnq?.file(file, bytes: bytes) { picture = PlatformImage(data: data) }
        }
    }
    /// Markdown as far as one line knows it, with boxes for tasks and names for files.
    static func readable(_ text: String) -> AttributedString {
        let lines = text.replacing(/!\[([^\]\n]*)\]\(fnq-file:[^)\n]*\)/) { "\($0.1)" }
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { line in line.replacing(#/^(\s*)[-*] \[ \] /#) { "\($0.1)☐ " }.replacing(#/^(\s*)[-*] \[[xXхХ]\] /#) { "\($0.1)☑ " }.replacing(#/^\#{1,6} /#, with: "").replacing(#/^(\s*)[-*] /#) { "\($0.1)• " } }
            .joined(separator: "\n")
        return (try? AttributedString(markdown: lines, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(lines)
    }
}

@MainActor struct LinkScreen: View {
    let hub: Hub
    var body: some View {
        let words = hub.words
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack { Spacer(); Button { hub.back() } label: { Icon("close").foregroundStyle(Color.soft).frame(width: 44, height: 44) }.buttonStyle(Press()).accessibilityLabel(words("close")).accessibilityIdentifier("close-link") }.padding(.trailing, -12)
                Text(words("connectComputer")).font(.title.weight(.semibold)).accessibilityAddTraits(.isHeader)
                Text(words("connectHow")).foregroundStyle(Color.soft).padding(.top, 10)
                ZStack {
                    RoundedRectangle(cornerRadius: 30).fill(Color(.sRGB, red: 5 / 255, green: 6 / 255, blue: 15 / 255))
                    Corners().stroke(Color.accent, style: StrokeStyle(lineWidth: 2.5, lineCap: .round)).padding(18)
                    Logo().foregroundStyle(.white).frame(width: 142, height: 142)
                }
                .frame(width: 246, height: 246).frame(maxWidth: .infinity).padding(.vertical, 24).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 12) {
                    step("check", "direct"); step("lock", "sealed"); step("history", "nothingLost")
                }
                Text(words("connectSoon")).font(.subheadline).foregroundStyle(Color.soft).padding(.top, 18)
            }.padding(.horizontal, 24).padding(.bottom, 24)
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 8) {
                Button(words("openCopy")) { hub.sheet = .copies }.buttonStyle(Wide()).accessibilityIdentifier("open-copy")
                if !hub.linkAnswered { Button { hub.answerLink() } label: { Text(words("notNow")).font(.subheadline).foregroundStyle(Color.soft).frame(minWidth: 120, minHeight: 44).contentShape(Rectangle()) }.buttonStyle(Press()) }
            }.padding(.horizontal, 20).padding(.bottom, 8).background(Color.bg)
        }
    }
    private func step(_ icon: String, _ key: String) -> some View {
        HStack(alignment: .top, spacing: 11) {
            Icon(icon).foregroundStyle(Paint.good.color)
            Text("\(Text(hub.words(key)).fontWeight(.medium)) \(Text(hub.words(key + "More")).foregroundStyle(Color.soft))")
        }.accessibilityElement(children: .combine)
    }
}
/// The four corners of a view finder.
struct Corners: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        let long = r.width * 0.2, bend = 20.0
        for (x, y, dx, dy) in [(r.minX, r.minY, 1.0, 1.0), (r.maxX, r.minY, -1, 1), (r.maxX, r.maxY, -1, -1), (r.minX, r.maxY, 1, -1)] {
            p.move(to: CGPoint(x: x, y: y + dy * long))
            p.addLine(to: CGPoint(x: x, y: y + dy * bend))
            p.addQuadCurve(to: CGPoint(x: x + dx * bend, y: y), control: CGPoint(x: x, y: y))
            p.addLine(to: CGPoint(x: x + dx * long, y: y))
        }
        return p
    }
}
