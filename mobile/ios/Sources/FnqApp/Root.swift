import FnqKit
import SwiftUI
import WebKit

@MainActor public struct RootView: View {
    @Bindable var hub: Hub
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var calm
    public init(_ hub: Hub) { self.hub = hub }

    public var body: some View {
        ZStack {
            Color.bg.ignoresSafeArea()
            if let problem = hub.problem { ProblemScreen(hub: hub, problem: problem) } else { screen }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { if hub.problem == nil, hub.place != .link { Bar(hub: hub) } }
        // The keyboard of a page is WebKit's business. Only fnq's own fields move above it.
        .ignoresSafeArea(hub.typing == nil && hub.place != .link ? .keyboard : [], edges: .bottom)
        .overlay(alignment: .bottom) { ToastView(hub: hub) }
        .overlay { if phase != .active, hub.showsPrivate { Curtain() } }
        .animation(calm ? nil : .easeOut(duration: 0.18), value: hub.place)
        .animation(calm ? nil : .easeOut(duration: 0.18), value: hub.toast)
        .sheet(item: $hub.sheet) { SheetView(hub: hub, sheet: $0) }
        .modifier(Questions(hub: hub))
        .foregroundStyle(Color.ink)
        .tint(.accent)
        .preferredColorScheme(.dark)
        .environment(\.locale, Locale(identifier: hub.words.language))
        .onOpenURL { hub.received($0) }
        .onChange(of: phase) { _, now in
            if now == .active { Task { await hub.fetchGifts(); await hub.exchange.byItself() } } else { hub.keepNow() }
            hub.exchange.isInFront(now == .active)
            if now == .background { hub.exchange.wentAway() }
        }
    }
    @ViewBuilder private var screen: some View {
        switch hub.place {
        case .home: HomeScreen(hub: hub)
        case .page(let id): if let tab = hub.tabs[id] { PageScreen(hub: hub, page: hub.web(tab)) }
        case .folder(let id): if let folder = hub.folder(id) { FolderScreen(hub: hub, folder: folder) }
        case .board(let id): BoardScreen(hub: hub, board: id)
        case .tabs(let id): TabsScreen(hub: hub, folder: hub.folder(id), tabs: hub.tabs.of(id), isPrivate: false)
        case .privates: TabsScreen(hub: hub, folder: nil, tabs: hub.tabs.privates, isPrivate: true)
        case .link: LinkScreen(hub: hub)
        }
        if let typing = hub.typing, typing.what != .note { Suggestions(hub: hub, typing: typing) }
    }
}
extension Hub {
    var showsPrivate: Bool { place == .privates || { if case .page = place { tabs.now?.isPrivate ?? false } else { false } }() }
}

/// Lies over private pages before the system takes its picture of the app.
@MainActor struct Curtain: View {
    var body: some View { ZStack { Color.bg; Logo().foregroundStyle(.white).frame(width: 64, height: 64) }.ignoresSafeArea() }
}

@MainActor struct ToastView: View {
    let hub: Hub
    var body: some View {
        if let toast = hub.toast {
            HStack(spacing: 14) {
                Text(toast.text).font(.subheadline).lineLimit(3)
                if let action = toast.action {
                    Button(action) { hub.hush(); toast.run?() }.font(.subheadline.weight(.semibold)).foregroundStyle(Color.accent).frame(minHeight: 44)
                }
            }
            .padding(.horizontal, 16).frame(minHeight: 48)
            .background(Color.raised, in: RoundedRectangle(cornerRadius: 16))
            .overlay { RoundedRectangle(cornerRadius: 16).stroke(Color.line) }
            .shadow(color: .black.opacity(0.4), radius: 20, y: 8)
            .padding(.horizontal, 16).padding(.bottom, 132)
            .transition(.opacity)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("toast")
        }
    }
}

/// What pages ask, in the system's own windows. The name of the site always stands in it.
@MainActor struct Questions: ViewModifier {
    let hub: Hub
    @State private var text = ""
    @Environment(\.openURL) private var openURL
    func body(content: Content) -> some View {
        let question = hub.questions.first
        content
            .alert(title(question), isPresented: Binding(get: { question != nil }, set: { if !$0, let question { hub.answer(question, nil) } }), presenting: question) { q in
                switch q.kind {
                case .alert: Button("OK") { hub.answer(q, "") }
                case .confirm:
                    Button("OK") { hub.answer(q, "") }
                    Button(hub.words("cancel"), role: .cancel) { hub.answer(q, nil) }
                case .prompt:
                    TextField("", text: $text)
                    Button("OK") { hub.answer(q, text) }
                    Button(hub.words("cancel"), role: .cancel) { hub.answer(q, nil) }
                case .leave(let url):
                    Button(hub.words("openIt")) { hub.answer(q, ""); openURL(url) }
                    Button(hub.words("cancel"), role: .cancel) { hub.answer(q, nil) }
                }
            } message: { q in
                if case .leave = q.kind { Text(hub.words("leaveText", q.site, q.text)) } else { Text(q.text) }
            }
            .onChange(of: question?.id) { if case .prompt(let usual)? = question?.kind { text = usual } else { text = "" } }
    }
    private func title(_ q: Question?) -> String { if case .leave? = q?.kind { hub.words("leaveTitle") } else { q?.site ?? "" } }
}

@MainActor struct ProblemScreen: View {
    let hub: Hub
    let problem: Failure
    var body: some View {
        VStack(spacing: 18) {
            Logo().foregroundStyle(.white).frame(width: 56, height: 56)
            Text(hub.sentence(for: problem.code)).multilineTextAlignment(.center)
            Button(hub.words("again")) { Task { await hub.open() } }.buttonStyle(Wide(main: true))
            Button(hub.words("openCopy")) { hub.sheet = .copies }.buttonStyle(Wide())
        }
        .padding(24)
    }
}

/* ---------- the bar ---------- */

/// Everything that a thumb needs: a field, and five keys under it.
@MainActor struct Bar: View {
    @Bindable var hub: Hub
    @FocusState private var focused: Bool
    #if os(iOS)
    @State private var picked: PhotosPickerItem?
    #endif

    var body: some View {
        VStack(spacing: 6) {
            switch hub.place {
            case .tabs, .privates: if hub.typing == nil { Beads(hub: hub) } else { field }
            default: field.highPriorityGesture(leafing, including: hub.typing == nil ? .all : .subviews)
            }
            if hub.typing == nil { keys.contentShape(Rectangle()).highPriorityGesture(leafing) }
        }
        .padding(.horizontal, 12).padding(.top, 8).padding(.bottom, 2)
        .background { background.ignoresSafeArea(edges: .bottom) }
        .accessibilityAction(named: hub.words("nextFolder")) { hub.leaf(1) }
        .accessibilityAction(named: hub.words("previousFolder")) { hub.leaf(-1) }
    }
    /// From one folder to the next, along the field or the keys. It goes before the keys, which want a tap. The row of folders scrolls by itself.
    private var leafing: some Gesture {
        DragGesture(minimumDistance: 24).onEnded { move in
            guard hub.typing == nil, abs(move.translation.width) > 48, abs(move.translation.width) > 2 * abs(move.translation.height) else { return }
            hub.leaf(move.translation.width < 0 ? 1 : -1)
        }
    }
    @ViewBuilder private var background: some View {
        switch hub.place {
        case .home, .board: LinearGradient(colors: [.bg.opacity(0), .bg], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.26))
        default: Color.bg.overlay(alignment: .top) { Color.line.frame(height: 1) }
        }
    }

    /* the field */

    @ViewBuilder private var field: some View {
        HStack(spacing: 8) {
            HStack(spacing: 10) { if hub.typing == nil { resting } else { writing } }
                .padding(.leading, 16).padding(.trailing, 6).frame(minHeight: 50)
                .background(Color.surface, in: RoundedRectangle(cornerRadius: 18))
                .overlay(alignment: .bottomLeading) { if hub.typing == nil, case .page = hub.place, let page = hub.page, page.isLoading { Progress(share: page.progress) } }
                .clipShape(RoundedRectangle(cornerRadius: 18))
                .overlay { RoundedRectangle(cornerRadius: 18).stroke(Color.line) }
            if hub.typing != nil { Button(hub.words("cancel")) { hub.typing = nil }.font(.subheadline).foregroundStyle(Color.soft).frame(minHeight: 44).padding(.horizontal, 4) }
        }
    }
    @ViewBuilder private var resting: some View {
        let words = hub.words
        switch hub.place {
        case .page:
            let page = hub.page, folder = hub.folder(hub.tabs.now?.folder)
            Button { hub.startTyping() } label: {
                HStack(spacing: 10) {
                    if page?.isPrivate == true { Icon("lock", 18).foregroundStyle(Color.soft) } else {
                        RoundedRectangle(cornerRadius: 3).fill((folder?.color.paint ?? .soft).color).frame(width: 9, height: 9)
                    }
                    Text(Address.shown(page?.url)).font(.body.weight(.medium)).lineLimit(1).truncationMode(.head).frame(maxWidth: .infinity, alignment: .leading)
                }.frame(minHeight: 50).contentShape(Rectangle())
            }
            .buttonStyle(Press()).accessibilityLabel("\(words("searchOrAddress")), \(Address.shown(page?.url))").accessibilityIdentifier("address")
            Button { hub.sheet = .blocking } label: {
                HStack(spacing: 6) {
                    Icon("shield").opacity(hub.shield.phase == .on && !hub.shield.isOff(page?.url?.host()) ? 1 : 0.4)
                    if let n = page?.blocked, n > 0 { Text("\(n)").font(.footnote.monospacedDigit()) }
                }.foregroundStyle(Color.soft).frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(Press()).accessibilityLabel("\(words("blockingTitle")), \(words.count("blockedCount", page?.blocked ?? 0))").accessibilityIdentifier("shield")
        case .folder(let id): hint("search", words("findOrAdd", hub.folder(id)?.name ?? ""))
        case .board(let id):
            hint("pen", words("newNote"))
            #if os(iOS)
            PhotosPicker(selection: $picked, matching: .images) { Icon("picture").foregroundStyle(Color.soft).frame(width: 44, height: 44) }
                .accessibilityLabel(words("addPicture"))
                .onChange(of: picked) { if let picked { self.picked = nil; Task { await addPicture(picked, to: id) } } }
            #else
            Icon("picture").foregroundStyle(Color.soft).frame(width: 44, height: 44)
            #endif
        default: hint("search", words("searchOrAddress"))
        }
    }
    private func hint(_ icon: String, _ text: String) -> some View {
        Button { hub.startTyping() } label: {
            HStack(spacing: 10) { Icon(icon); Text(text).font(.body).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading) }.foregroundStyle(Color.soft).frame(minHeight: 50).contentShape(Rectangle())
        }
        .buttonStyle(Press()).accessibilityIdentifier("address")
    }
    @ViewBuilder private var writing: some View {
        let isNote = hub.typing?.what == .note
        let text = Binding(get: { hub.typing?.text ?? "" }, set: { hub.typing?.text = $0 })
        TextField(isNote ? hub.words("newNote") : hub.words("searchOrAddress"), text: text, axis: isNote ? .vertical : .horizontal)
            .textFieldStyle(.plain).font(.body).lineLimit(isNote ? 1...6 : 1...1).padding(.vertical, 12)
            .focused($focused).onAppear { focused = true }
            .onSubmit { Task { await hub.submit() } }
            .modifier(Keyboard(isNote: isNote))
            .accessibilityIdentifier("typing")
        if isNote {
            Button { Task { await hub.submit() } } label: { Icon("up").foregroundStyle(Color.bg).padding(6).background(Color.ink, in: Circle()).frame(width: 44, height: 44) }
                .buttonStyle(Press()).accessibilityLabel(hub.words("save")).accessibilityIdentifier("send")
        } else if !text.wrappedValue.isEmpty {
            Button { text.wrappedValue = "" } label: { Icon("close", 18).foregroundStyle(Color.soft).frame(width: 44, height: 44) }.buttonStyle(Press()).accessibilityLabel(hub.words("clearField"))
        }
    }

    /* the keys */

    private var keys: some View {
        HStack {
            first
            Spacer(minLength: 0)
            second
            Spacer(minLength: 0)
            Button { hub.go(.home) } label: { Logo().frame(width: 30, height: 30).foregroundStyle(Color.ink).frame(width: 56, height: 44) }.buttonStyle(Press()).accessibilityLabel(hub.words("homeKey")).accessibilityIdentifier("star")
            Spacer(minLength: 0)
            Button { hub.showTabs() } label: {
                Text("\(hub.count)").font(.system(size: 12, weight: .bold)).monospacedDigit().padding(.horizontal, 4).frame(minWidth: 23, minHeight: 23)
                    .overlay { RoundedRectangle(cornerRadius: 7).stroke(lineWidth: 1.75) }.foregroundStyle(isTabs ? Color.ink : .soft).frame(width: 56, height: 44)
            }
            .buttonStyle(Press()).accessibilityLabel("\(hub.words("tabsKey")), \(hub.count)").accessibilityIdentifier("tabs")
            Spacer(minLength: 0)
            last
        }
    }
    private var isTabs: Bool { switch hub.place { case .tabs, .privates: true; default: false } }
    @ViewBuilder private var first: some View {
        switch hub.place {
        case .tabs, .privates: key("lock", hub.words("privateKey"), on: hub.place == .privates) { hub.go(hub.place == .privates ? .tabs(nil) : .privates) }
        // Books come here with the second version.
        case .home: Color.clear.frame(width: 56, height: 44)
        default: key("left", hub.words("backKey"), on: hub.canGoBack) { hub.back() }
        }
    }
    @ViewBuilder private var second: some View {
        switch hub.place {
        case .tabs: key("archive", hub.words("putAwayKey")) { hub.sheet = .putAway }
        case .privates: key("close", hub.words("closeAll")) { hub.close(hub.tabs.privates.map(\.id)) }
        case .board: key("board", hub.words("boardKey"), on: true) { hub.sheet = .boards }
        default: key("board", hub.words("boardKey")) { hub.go(.board(hub.here)) }
        }
    }
    @ViewBuilder private var last: some View {
        if isTabs { key("plus", hub.words(hub.place == .privates ? "newPrivateTab" : "newTab"), on: true) { hub.startTyping() } } else { key("more", hub.words("moreKey")) { hub.sheet = .more } }
    }
    private func key(_ icon: String, _ label: String, on: Bool = false, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Icon(icon).foregroundStyle(on ? Color.ink : .soft).frame(width: 56, height: 44) }.buttonStyle(Press()).accessibilityLabel(label).accessibilityIdentifier("key-\(icon)")
    }
}

@MainActor struct Progress: View {
    let share: Double
    var body: some View { GeometryReader { g in Color.accent.frame(width: g.size.width * share, height: 2).frame(maxHeight: .infinity, alignment: .bottom) }.accessibilityHidden(true) }
}
@MainActor struct Keyboard: ViewModifier {
    let isNote: Bool
    func body(content: Content) -> some View {
        #if os(iOS)
        if isNote { content } else {
            content.keyboardType(.webSearch).textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.go)
                .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)) { ($0.object as? UITextField)?.selectAll(nil) }
        }
        #else
        content
        #endif
    }
}

/// The folders one can swipe through.
@MainActor struct Beads: View {
    let hub: Hub
    var body: some View {
        if hub.place == .privates { Text(hub.words("privateNote")).font(.footnote).foregroundStyle(Color.soft).multilineTextAlignment(.center).padding(.horizontal, 12).padding(.vertical, 4) } else {
            ScrollViewReader { reader in
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 0) {
                        ForEach(hub.row, id: \.self) { id in
                            let folder = hub.folder(id), on = hub.here == id
                            Button { hub.go(.tabs(id)) } label: {
                                Face(folder: folder, size: 24, picture: hub.picture(of: folder))
                                    .overlay { if on { RoundedRectangle(cornerRadius: 10).stroke((folder?.color.paint ?? .soft).color, lineWidth: 2).padding(-4) } }
                                    .frame(width: 44, height: 44)
                            }
                            .buttonStyle(Press()).accessibilityLabel(folder?.name ?? hub.words("noFolderTabs")).accessibilityAddTraits(on ? .isSelected : []).id(id)
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
                .defaultScrollAnchor(.center)
                .onChange(of: hub.here, initial: true) { reader.scrollTo(hub.here, anchor: .center) }
            }
            .frame(height: 44)
        }
    }
}
extension Hub { func picture(of folder: Folder?) -> PlatformImage? { (folder?.look?.avatar?.file?.0).flatMap { pictures[$0] } } }
#if os(iOS)
import PhotosUI
import UniformTypeIdentifiers
extension Bar {
    /// A picture is made smaller and written anew, so neither the place nor the camera stays in it.
    private func addPicture(_ item: PhotosPickerItem, to board: String?) async {
        guard let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) else { return hub.failed(Failure("other")) }
        let share = min(1, 2400 / max(image.size.width, image.size.height))
        let size = CGSize(width: image.size.width * share, height: image.size.height * share)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let small = UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.85) { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        await hub.addCard(on: board) { try await $0.addPicture(small, name: "photo.jpg", mime: "image/jpeg", on: board) }
    }
}
#endif
