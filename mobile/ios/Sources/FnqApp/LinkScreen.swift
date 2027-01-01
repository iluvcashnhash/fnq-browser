import FnqKit
import SwiftUI

/// Connecting a computer, and everything about the exchange with it.
@MainActor struct LinkScreen: View {
    let hub: Hub
    /// Another code is to be read although there is a computer already.
    @State private var anew = false
    @State private var code = ""
    @State private var forgets: Computer?
    @State private var undoes = false
    private enum Part { case name, code }
    @FocusState private var part: Part?
    private var exchange: Exchange { hub.exchange }
    private var connects: Bool { exchange.computers.isEmpty || anew }

    var body: some View {
        let words = hub.words
        ScrollViewReader { reader in ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text(words(connects ? "connectComputer" : "computerKey")).font(.title.weight(.semibold)).accessibilityAddTraits(.isHeader).id("top")
                VStack(alignment: .leading, spacing: 18) {
                    if let run = exchange.run { running(run) } else {
                        if let trouble = exchange.trouble { Trouble(hub: hub, code: trouble) }
                        if let result = exchange.result { Outcome(hub: hub, result: result) }
                        if let undone = exchange.undone { taken(undone) }
                        if connects { form } else { ForEach(exchange.computers) { about($0) }; more }
                    }
                    Text(words("notAudited")).font(.footnote).foregroundStyle(Color.soft).accessibilityIdentifier("not-audited")
                    if connects, exchange.run == nil { others }
                }.padding(.top, 14)
            }.padding(.horizontal, 24).padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.interactively)
        // What has just happened stands at the top, and somebody may have been further down.
        .onChange(of: exchange.run?.id) { reader.scrollTo("top", anchor: .top) }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            HStack { Spacer(); Button { hub.back() } label: { Icon("close").foregroundStyle(Color.soft).frame(width: 44, height: 44) }.buttonStyle(Press()).accessibilityLabel(words("close")).accessibilityIdentifier("close-link") }.padding(.trailing, 12).background(Color.bg)
        }
        .safeAreaInset(edge: .bottom) { below }
        .onChange(of: exchange.result) { if exchange.result != nil { anew = false } }
        // Whoever goes away takes the code along.
        .onDisappear { code = "" }
        .alert(words("forgetTitle", forgets?.name ?? ""), isPresented: Binding(get: { forgets != nil }, set: { if !$0 { forgets = nil } }), presenting: forgets) { one in
            Button(words("forgetKey"), role: .destructive) { Task { await exchange.forget(one) } }
            Button(words("cancel"), role: .cancel) {}
        } message: { _ in Text(words("forgetText")) }
        .alert(words("undoTitle"), isPresented: $undoes) {
            Button(words("undoDo"), role: .destructive) { Task { await exchange.undo() } }
            Button(words("cancel"), role: .cancel) {}
        } message: { Text(words("undoText")) }
    }

    /* ---------- the key for the thumb ---------- */

    @ViewBuilder private var below: some View {
        let words = hub.words
        VStack(spacing: 8) {
            if let run = exchange.run {
                Button(words(run.stopping ? "breakingOff" : "breakOff")) { exchange.breakOff() }.buttonStyle(Wide()).disabled(run.stopping).accessibilityIdentifier("break-off")
            } else if connects, part == .code || !code.isEmpty {
                Button(words("connectKey"), action: use).buttonStyle(Wide(main: true)).disabled(code.isEmpty).opacity(code.isEmpty ? 0.5 : 1).accessibilityIdentifier("use-code")
            } else if connects, part == nil {
                Button { hub.sheet = .scan } label: { HStack(spacing: 10) { Icon("camera"); Text(words("scanKey")) } }.buttonStyle(Wide(main: true)).accessibilityIdentifier("scan")
            } else if exchange.computers.count == 1, let one = exchange.computers.first { now(one) }
        }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 8).background(Color.bg)
    }
    private func now(_ computer: Computer) -> some View {
        Button(hub.words("exchangeNow")) { Task { await exchange.exchange(with: computer) } }.buttonStyle(Wide(main: true)).accessibilityIdentifier("exchange-now")
    }

    /* ---------- while it runs ---------- */

    private func running(_ run: Exchange.Run) -> some View {
        let words = hub.words
        return Box {
            HStack(spacing: 12) {
                ProgressView().tint(.accent).accessibilityHidden(true)
                Text(run.name.map { words("exchangingWith", $0) } ?? words("connecting")).fontWeight(.semibold).frame(maxWidth: .infinity, alignment: .leading)
                Text(run.began, style: .timer).font(.footnote.monospacedDigit()).foregroundStyle(Color.soft).accessibilityHidden(true)
            }
            Text(words("exchangeMeanwhile")).foregroundStyle(Color.soft)
        }.accessibilityElement(children: .combine).accessibilityIdentifier("exchange-runs")
    }

    /* ---------- a computer that is connected ---------- */

    private func about(_ computer: Computer) -> some View {
        let words = hub.words
        return Box {
            VStack(alignment: .leading, spacing: 2) {
                Text(computer.name).font(.title3.weight(.semibold))
                Text(computer.last.map { words("lastExchange", Self.time($0, words.language)) } ?? words("noExchangeYet")).foregroundStyle(Color.soft)
            }.accessibilityElement(children: .combine).accessibilityIdentifier("computer")
            if exchange.computers.count > 1 { now(computer) }
            Button { forgets = computer } label: { label("trash", words("forgetKey"), Paint.danger.color) }.buttonStyle(Press()).accessibilityIdentifier("forget-computer")
        }
    }
    @ViewBuilder private var more: some View {
        let words = hub.words
        Text(words(exchange.paused ? "exchangePaused" : "exchangeByItself")).foregroundStyle(Color.soft)
        VStack(alignment: .leading, spacing: 0) {
            if exchange.undone == nil, exchange.computers.contains(where: { $0.last != nil }) {
                Button { undoes = true } label: { label("undo", words("undoExchange")) }.buttonStyle(Press()).accessibilityIdentifier("undo-exchange")
            }
            Button { anew = true } label: { label("plus", words("connectAnother")) }.buttonStyle(Press()).accessibilityIdentifier("connect-another")
        }
    }
    private func label(_ icon: String, _ text: String, _ color: Color = .ink) -> some View {
        HStack(spacing: 12) { Icon(icon, 20); Text(text).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading) }.foregroundStyle(color).frame(minHeight: 44)
    }
    private func taken(_ undone: Exchanged) -> some View {
        Box {
            Text(hub.words("undone")).fontWeight(.semibold)
            Text(hub.words("undoneMore", undone.name)).foregroundStyle(Color.soft)
        }.accessibilityElement(children: .combine).accessibilityIdentifier("exchange-undone")
    }
    static func time(_ date: Date, _ language: String) -> String {
        let f = DateFormatter()
        (f.locale, f.dateStyle, f.timeStyle, f.doesRelativeDateFormatting) = (Locale(identifier: language), .medium, .short, true)
        return f.string(from: date)
    }

    /* ---------- connecting ---------- */

    @ViewBuilder private var form: some View {
        let words = hub.words
        Text(words("connectHow")).foregroundStyle(Color.soft)
        ZStack {
            RoundedRectangle(cornerRadius: 30).fill(Color(.sRGB, red: 5 / 255, green: 6 / 255, blue: 15 / 255))
            Corners().stroke(Color.accent, style: StrokeStyle(lineWidth: 2.5, lineCap: .round)).padding(14)
            Logo().foregroundStyle(.white).frame(width: 84, height: 84)
        }
        .frame(width: 164, height: 164).frame(maxWidth: .infinity).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 12) { step("check", "direct"); step("lock", "sealed"); step("history", "nothingLost") }
        VStack(alignment: .leading, spacing: 6) {
            Text(words("phoneName")).font(.subheadline).foregroundStyle(Color.soft).accessibilityHidden(true)
            TextField(Exchange.usual, text: Binding(get: { exchange.name }, set: { exchange.name = $0 })).modifier(Field()).accessibilityLabel(words("phoneName")).accessibilityIdentifier("phone-name")
                .focused($part, equals: .name)
                .onSubmit { hub.keepNow() }
        }
        VStack(alignment: .leading, spacing: 6) {
            Text(words("codeField")).font(.subheadline).foregroundStyle(Color.soft).accessibilityHidden(true)
            // Hidden like a password: the code is one for five minutes, and keyboards learn nothing from such a field.
            SecureField(words("codeHint"), text: $code).modifier(Field()).accessibilityLabel(words("codeField")).accessibilityIdentifier("code-field")
                .focused($part, equals: .code)
                #if os(iOS)
                .textContentType(.oneTimeCode).textInputAutocapitalization(.never)
                #endif
                .onSubmit(use)
        }
    }
    private func use() {
        guard !code.isEmpty else { return }
        let text = code
        (code, part) = ("", nil)
        Task { await exchange.pair(text) }
    }
    @ViewBuilder private var others: some View {
        let words = hub.words
        VStack(spacing: 8) {
            if exchange.computers.isEmpty {
                Button(words("openCopy")) { hub.sheet = .copies }.buttonStyle(Wide()).accessibilityIdentifier("open-copy")
                if !hub.linkAnswered { quiet("notNow") { hub.answerLink() } }
            } else { quiet("cancel") { anew = false } }
        }.frame(maxWidth: .infinity)
    }
    private func quiet(_ word: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Text(hub.words(word)).font(.subheadline).foregroundStyle(Color.soft).frame(minWidth: 120, minHeight: 44).contentShape(Rectangle()) }.buttonStyle(Press())
    }
    private func step(_ icon: String, _ key: String) -> some View {
        HStack(alignment: .top, spacing: 11) {
            Icon(icon).foregroundStyle(Paint.good.color)
            Text("\(Text(hub.words(key)).fontWeight(.medium)) \(Text(hub.words(key + "More")).foregroundStyle(Color.soft))")
        }.accessibilityElement(children: .combine)
    }
}
extension Hub { func openSettings() {
    #if os(iOS)
    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
    #endif
} }
extension Exchange {
    /// What stands under the line of the menu.
    var line: String? {
        guard let words = hub?.words else { return nil }
        if run != nil { return words("exchangeRuns") }
        guard let one = computers.max(by: { $0.seen < $1.seen }) else { return nil }
        return [one.name, one.last.map { LinkScreen.time($0, words.language) }].compactMap { $0 }.joined(separator: ", ")
    }
}

struct Field: ViewModifier {
    func body(content: Content) -> some View {
        content.textFieldStyle(.plain).autocorrectionDisabled().font(.body).padding(.horizontal, 14).frame(minHeight: 50).background(Color.raised, in: RoundedRectangle(cornerRadius: 14))
    }
}
struct Box<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 10) { content }
            .padding(16).frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.surface, in: RoundedRectangle(cornerRadius: 17)).overlay { RoundedRectangle(cornerRadius: 17).stroke(Color.line) }
    }
}

/// What an exchange has done to this phone, without a word about what it has not.
@MainActor struct Outcome: View {
    let hub: Hub
    let result: Exchanged
    var body: some View {
        Box {
            HStack(spacing: 10) { Icon("check").foregroundStyle(Paint.good.color); Text(hub.words("exchangeDone", result.name)).fontWeight(.semibold) }
            ForEach(Self.lines(result, hub.words), id: \.self) { Text($0).foregroundStyle(Color.soft) }
        }.accessibilityElement(children: .combine).accessibilityIdentifier("exchange-result")
    }
    static func lines(_ r: Exchanged, _ words: Words) -> [String] {
        let here = [("resultAdded", r.added), ("resultChanged", r.changed), ("resultRemoved", r.removed)].filter { $0.1 > 0 }.map { words($0.0, "\($0.1)") }
        return [here.isEmpty ? words("resultNothing") : words("resultHere", here.joined(separator: ", "))]
            + [("resultBoth", r.keptBoth), ("resultMissing", r.missingFiles), ("resultLeft", r.leftAlone)].filter { $0.1 > 0 }.map { words($0.0, "\($0.1)") }
    }
}

/// What went wrong, in words that say what to do.
@MainActor struct Trouble: View {
    let hub: Hub
    let code: String
    var body: some View {
        Box {
            HStack(alignment: .top, spacing: 10) { Icon("alert").foregroundStyle(Paint.danger.color); Text(hub.sentence(for: code)).frame(maxWidth: .infinity, alignment: .leading) }
                .accessibilityElement(children: .combine).accessibilityIdentifier("exchange-trouble")
            if code == "meet_unreachable" {
                Button { hub.openSettings() } label: { HStack(spacing: 12) { Icon("options", 20); Text(hub.words("phoneSettings")).frame(maxWidth: .infinity, alignment: .leading) }.frame(minHeight: 44) }.buttonStyle(Press()).accessibilityIdentifier("phone-settings")
            }
        }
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
