import FnqKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// "Share" in another app: a folder is chosen, and the link or text lies sealed until fnq fetches it.
@objc final class ShareController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        overrideUserInterfaceStyle = .dark
        let host = UIHostingController(rootView: ShareView(items: extensionContext?.inputItems as? [NSExtensionItem] ?? [], end: { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) }))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }
}

struct ShareView: View {
    let items: [NSExtensionItem]
    let end: () -> Void
    private let words = Words()
    private let door = try? Shelf.door()
    /// `bg` and `accent` of the app, whose screens are not in here.
    private static let navy = Color(red: 13 / 255, green: 16 / 255, blue: 33 / 255), accent = Color(red: 170 / 255, green: 182 / 255, blue: 1)
    @State private var gift: Door.Gift?
    @State private var trouble: String?
    init(items: [NSExtensionItem], end: @escaping () -> Void) { (self.items, self.end) = (items, end) }

    var body: some View {
        NavigationStack {
            Group {
                if let trouble { Text(trouble).multilineTextAlignment(.center).foregroundStyle(.secondary).padding(32) } else if let gift, let door {
                    List {
                        Section {
                            VStack(alignment: .leading, spacing: 2) {
                                if !gift.title.isEmpty { Text(gift.title).font(.headline).lineLimit(2) }
                                Text(gift.text.isEmpty ? gift.url : gift.text).font(.subheadline).foregroundStyle(.secondary).lineLimit(3)
                            }.accessibilityElement(children: .combine)
                        }
                        Section {
                            row(nil, gift.text.isEmpty ? words("putAwayTitle") : words("sharedBoard"), sign: "", depth: 0)
                            ForEach(door.rooms()) { room in row(room.id, room.name, sign: room.sign, depth: room.depth) }
                        }
                    }.scrollContentBackground(.hidden)
                } else { ProgressView() }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Self.navy)
            .navigationTitle(words("shareWhere")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(words("cancel"), action: end) } }
        }
        .tint(Self.accent)
        .task {
            if door == nil { trouble = words("shareOpenFirst"); return }
            gift = await read()
            if gift == nil { trouble = words("shareNothing") }
        }
    }
    private func row(_ id: String?, _ name: String, sign: String, depth: Int) -> some View {
        Button {
            guard var gift, let door else { return }
            gift.folder = id
            do { try door.put(gift); end() } catch { trouble = words("error_other") }
        } label: {
            HStack(spacing: 12) { Text(sign.isEmpty ? String(name.prefix(1)).uppercased() : sign).frame(width: 30).accessibilityHidden(true); Text(name).foregroundStyle(Color.primary) }.padding(.leading, Double(min(depth, 4)) * 20)
        }.accessibilityIdentifier("room \(name)")
    }
    /// An address, a text, or a text with the address of its page.
    private func read() async -> Door.Gift? {
        var gift = Door.Gift(folder: nil, title: "", url: "", text: "")
        for item in items {
            if gift.title.isEmpty { gift.title = item.attributedTitle?.string ?? "" }
            for from in item.attachments ?? [] {
                if from.hasItemConformingToTypeIdentifier(UTType.url.identifier), let url = try? await from.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL, Address.isWeb(url) { gift.url = url.absoluteString }
                else if from.hasItemConformingToTypeIdentifier(UTType.plainText.identifier), let text = try? await from.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
                    let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    if gift.url.isEmpty, let url = URL(string: clean), Address.isWeb(url) { gift.url = clean } else { gift.text = clean }
                }
            }
            // Apps put the name of a page there, next to its address.
            let said = item.attributedContentText?.string.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !gift.url.isEmpty, gift.text.isEmpty, gift.title.isEmpty, said != gift.url { gift.title = String(said.prefix(300)) }
        }
        if gift.url.isEmpty && gift.text.isEmpty { return nil }
        if gift.title.isEmpty, !gift.url.isEmpty { gift.title = Address.shown(URL(string: gift.url)) }
        return gift
    }
}
