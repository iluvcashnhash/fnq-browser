import FnqKit
import SwiftUI
import WebKit

/// A web view in the hands of SwiftUI. The same place shows one page after another. A page keeps its size until the place knows its own:
/// one that is nothing wide for a moment would lay itself out for that.
struct WebBox { let view: WKWebView }
#if os(iOS)
final class PageBox: UIView {
    override func layoutSubviews() { super.layoutSubviews(); fit() }
}
extension WebBox: UIViewRepresentable {
    func makeUIView(context: Context) -> PageBox { PageBox() }
    func updateUIView(_ box: PageBox, context: Context) { box.show(view) }
}
#else
final class PageBox: NSView {
    override func layout() { super.layout(); fit() }
}
extension WebBox: NSViewRepresentable {
    func makeNSView(context: Context) -> PageBox { PageBox() }
    func updateNSView(_ box: PageBox, context: Context) { box.show(view) }
}
#endif
extension PageBox {
    func show(_ view: WKWebView) {
        guard view.superview !== self else { return }
        subviews.forEach { $0.removeFromSuperview() }
        addSubview(view)
        fit()
    }
    fileprivate func fit() { if !bounds.isEmpty { for view in subviews where view.frame != bounds { view.frame = bounds } } }
}

@MainActor struct PageScreen: View {
    let hub: Hub
    let page: SitePage
    var body: some View {
        if let problem = page.problem {
            VStack(alignment: .leading, spacing: 12) {
                Text(hub.words("pageFailed")).font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
                Text(Address.shown(page.wanted)).foregroundStyle(Color.soft)
                Text(hub.words(problem))
                Button(hub.words("again")) { page.reload() }.buttonStyle(Wide(main: true)).padding(.top, 8)
            }
            .padding(24).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        } else {
            WebBox(view: page.view)
        }
    }
}

@MainActor struct Suggestions: View {
    let hub: Hub
    let typing: Typing
    private struct Row: Identifiable { let id: String; let icon: String; let title: String; let more: String; let run: () -> Void }

    var body: some View {
        GeometryReader { room in ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(rows) { row in
                    Button(action: row.run) {
                        HStack(spacing: 12) {
                            Icon(row.icon, 19).foregroundStyle(Color.soft).frame(width: 30, height: 30).background(Color.raised, in: RoundedRectangle(cornerRadius: 9))
                            VStack(alignment: .leading, spacing: 1) {
                                Text(row.title).font(.subheadline.weight(.medium)).lineLimit(1)
                                if !row.more.isEmpty { Text(row.more).font(.footnote).foregroundStyle(Color.soft).lineLimit(1) }
                            }.frame(maxWidth: .infinity, alignment: .leading)
                        }.frame(minHeight: 54)
                    }.buttonStyle(Press()).accessibilityElement(children: .combine).accessibilityIdentifier(row.id)
                    Divider().overlay(Color.line)
                }
            }.padding(.horizontal, 18).frame(minHeight: room.size.height, alignment: .bottom)
        }
        .defaultScrollAnchor(.bottom)
        #if os(iOS)
        .scrollDismissesKeyboard(.never)
        #endif
        }
        .background(Color.bg)
    }

    /// The nearest to the field comes last, where the thumb is.
    private var rows: [Row] {
        let words = hub.words, text = typing.text.trimmingCharacters(in: .whitespacesAndNewlines)
        let changed: Bool = if case .address(let tab?, _, _) = typing.what { text != hub.web(hub.tabs[tab]!).url?.absoluteString } else { true }
        let needles = changed ? text.lowercased().split(separator: " ") : []
        func fits(_ site: Site) -> Bool { needles.allSatisfy { site.title.lowercased().contains($0) || site.url.lowercased().contains($0) } }
        var out: [Row] = [], seen = Set<String>()
        func add(_ icon: String, _ site: Site, _ run: @escaping () -> Void) {
            guard out.count < 14, fits(site), seen.insert(site.url).inserted else { return }
            out.append(Row(id: "row \(site.url)", icon: icon, title: site.title.isEmpty ? Address.shown(URL(string: site.url)) : site.title, more: Address.shown(URL(string: site.url)), run: run))
        }
        func go(_ site: Site) -> () -> Void { { hub.typing?.text = site.url; Task { await hub.submit() } } }

        switch typing.what {
        case .address(_, _, let isPrivate):
            if !needles.isEmpty {
                if !isPrivate { for tab in hub.tabs.all where !tab.isPrivate { add("page", Site(title: tab.name, url: tab.url)) { hub.go(.page(tab.id)) } } }
                for folder in hub.folders { for item in folder.items { if case .site(let url) = item.target { let s = Site(title: item.title, url: url); add("folder", s, go(s)) } } }
                for thing in hub.shelf.values.joined() { if let url = thing.what.url { let s = Site(title: thing.title, url: url); add("bookmark", s, go(s)) } }
            }
            if !isPrivate { for visit in hub.history.find(needles.joined(separator: " "), most: 20) { let s = Site(title: visit.title, url: visit.url); add("history", s, go(s)) } }
            if changed, !text.isEmpty, Address.read(text) != Address.search(text) { out.insert(Row(id: "row search", icon: "search", title: text, more: words("searchFor")) { open(Address.search(text)) }, at: 0) }
        case .folder(let id):
            guard let folder = hub.folder(id) else { break }
            for tab in hub.tabs(in: folder) {
                switch tab {
                case .open(let t, _): add("page", Site(title: t.name, url: t.url)) { hub.go(.page(t.id)) }
                case .saved(let i, let url): let s = Site(title: i.title, url: url); add("page", s, go(s))
                case .window: break
                }
            }
            for thing in hub.shelf[id] ?? [] { if let url = thing.what.url { let s = Site(title: thing.title, url: url); add("bookmark", s, go(s)) } }
            if let url = Address.read(text) {
                if url != Address.search(text) {
                    let site = Site(title: Address.shown(url), url: url.absoluteString)
                    out.insert(Row(id: "add tab", icon: "plus", title: words("addTo", folder.name), more: words("asTab")) { hub.typing = nil; Task { await hub.save(site, to: folder, bookmark: false) } }, at: 0)
                    out.insert(Row(id: "add bookmark", icon: "plus", title: words("addTo", folder.name), more: words("asBookmark")) { hub.typing = nil; Task { await hub.save(site, to: folder, bookmark: true) } }, at: 0)
                } else { out.insert(Row(id: "row search", icon: "search", title: text, more: words("searchFor")) { open(url) }, at: 0) }
            }
        case .note: break
        }
        return out.reversed()
    }
    private func open(_ url: URL) { hub.typing?.text = url.absoluteString; Task { await hub.submit() } }
}
