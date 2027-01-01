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
