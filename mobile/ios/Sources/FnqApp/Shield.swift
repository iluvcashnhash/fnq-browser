import FnqKit
import Foundation
import Observation
import WebKit

/// The lists of EasyList and EasyPrivacy as rules of WebKit. They are made once for every version of the lists, and WebKit keeps them.
@MainActor @Observable public final class Shield {
    public enum Phase: Equatable { case preparing, on, failed }
    public private(set) var phase = Phase.preparing
    /// Hosts on which the person has switched it off.
    public private(set) var off: Set<String> = []
    @ObservationIgnored private var rules: [WKContentRuleList] = []
    @ObservationIgnored private var matcher: Matcher?
    @ObservationIgnored private var waiting: [WeakControl] = []
    private struct WeakControl { weak var control: WKUserContentController?; let host: String? }

    /// Counts up when `Lists` begins to write other rules out of the same lines.
    static let made = 1
    public init() {}

    /// `texts` are the lists, `version` says which. The store is another one in tests.
    public func prepare(_ texts: @escaping @Sendable () throws -> [String], version: String, store: WKContentRuleListStore = .default()) async {
        do {
            let names = ["net", "frames", "hiding"].map { "\($0)-\(version)-\(Self.made)" }
            var found: [WKContentRuleList] = []
            for name in names { if let list = try? await store.contentRuleList(forIdentifier: name) { found.append(list) } }
            let known = found.count == names.count
            let (matcher, sources) = try await Task.detached(priority: .userInitiated) {
                let lists = Lists(try texts())
                if lists.blocks.isEmpty { throw Failure("lists") }
                return (Matcher(lists), known ? [] : [lists.net, lists.frames, lists.hiding])
            }.value
            if !known {
                found = []
                for (name, source) in zip(names, sources) {
                    guard let list = try await store.compileContentRuleList(forIdentifier: name, encodedContentRuleList: source) else { throw Failure("lists", name) }
                    found.append(list)
                }
                for old in await store.availableIdentifiers() ?? [] where !names.contains(old) { try? await store.removeContentRuleList(forIdentifier: old) }
            }
            (self.matcher, rules, phase) = (matcher, found, .on)
            for w in waiting { if let control = w.control { dress(control, for: w.host) } }
            waiting = []
        } catch {
            phase = .failed
        }
    }

    public func isOff(_ host: String?) -> Bool { host.map(off.contains) ?? false }
    public func turn(_ host: String, off: Bool) { if off { self.off.insert(host) } else { self.off.remove(host) } }

    /// Gives a page the rules that are right for the host it goes to.
    func dress(_ control: WKUserContentController, for host: String?) {
        control.removeAllContentRuleLists()
        guard phase == .on else { waiting.append(WeakControl(control: control, host: host)); return }
        if !isOff(host) { rules.forEach(control.add) }
    }
    /// Whether something that did not load was stopped by the rules.
    func blocked(_ address: String, _ kind: Rule.Kind, on page: URL?) async -> Bool {
        guard phase == .on, !isOff(page?.host()), let matcher else { return false }
        return await Task.detached(priority: .utility) { matcher.blocks(address, kind: kind, on: page) }.value
    }
}

/// Tells the app what did not load. It runs in a world of its own: the page can neither see it nor call its handler,
/// and events that a page makes up are not trusted.
@MainActor final class Watch: NSObject, WKScriptMessageHandler {
    static let world = WKContentWorld.world(name: "fnq")
    private static let script = """
    addEventListener("error", (e) => {
      const node = e.target;
      if (!e.isTrusted || !(node instanceof Element)) return;
      const kind = { IMG: "image", INPUT: "image", SCRIPT: "script", LINK: "style-sheet", VIDEO: "media", AUDIO: "media", SOURCE: "media" }[node.tagName];
      const address = node.currentSrc || node.src || node.href;
      if (kind && typeof address === "string") webkit.messageHandlers.failed.postMessage([kind, address]);
    }, true);
    """
    private weak var page: SitePage?
    private init(_ page: SitePage) { self.page = page }
    static func put(into control: WKUserContentController, for page: SitePage) {
        control.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: world))
        control.add(Watch(page), contentWorld: world, name: "failed")
    }
    func userContentController(_ control: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String], body.count == 2, let kind = Rule.Kind(rawValue: body[0]) else { return }
        page?.failed(body[1], kind)
    }
}
