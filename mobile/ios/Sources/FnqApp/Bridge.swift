import FnqKit
import Foundation
import UniformTypeIdentifiers
import WebKit

/// fnq's own pages under a scheme that only their own web view knows. For every other one `fnq-page:` is an address without a meaning.
@MainActor final class Pages: NSObject, WKURLSchemeHandler {
    static let scheme = "fnq-page", host = "app"
    static func address(_ path: String, _ query: [String: String] = [:]) -> URL {
        var c = URLComponents()
        (c.scheme, c.host, c.path) = (scheme, host, "/" + path)
        if !query.isEmpty { c.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        return c.url!
    }
    /// Nothing from a network, and nobody around it.
    static let policy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; font-src 'self' data:; connect-src 'self' blob: data:; worker-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"
    private static let kinds = ["html": "text/html", "js": "text/javascript", "mjs": "text/javascript", "css": "text/css", "svg": "image/svg+xml", "json": "application/json", "png": "image/png", "woff2": "font/woff2", "txt": "text/plain"]
    private let root: URL
    init(_ root: URL) { self.root = root.standardizedFileURL.resolvingSymlinksInPath() }

    func file(for url: URL) -> URL? {
        guard url.scheme == Self.scheme, url.host() == Self.host else { return nil }
        let file = root.appending(path: url.path(percentEncoded: false)).standardizedFileURL.resolvingSymlinksInPath()
        return file.path.hasPrefix(root.path + "/") && Self.kinds[file.pathExtension] != nil ? file : nil
    }
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let file = file(for: url), let data = try? Data(contentsOf: file) else { task.didFailWithError(URLError(.fileDoesNotExist)); return }
        let headers = ["Content-Type": Self.kinds[file.pathExtension]! + "; charset=utf-8", "Content-Length": "\(data.count)", "Content-Security-Policy": Self.policy, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// The only way from a page to the core. It exists in the web view of fnq's own pages and nowhere else, and it still asks who calls:
/// the page itself, from the app's own scheme, and not a page inside it.
@MainActor final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "fnq"
    /// Gives the page `fnqTransport` before its own scripts run.
    static let script = """
    (() => {
      const listeners = [];
      const post = webkit.messageHandlers.fnq.postMessage.bind(webkit.messageHandlers.fnq);
      globalThis.fnqTransport = Object.freeze({ send: (text) => post(String(text)), onEvent: (fn) => { listeners.push(fn); } });
      Object.defineProperty(globalThis, "fnqEvent", { value: (text) => { for (const fn of listeners) fn(text); } });
    })();
    """
    /// The app shows the board's name and the way to other boards itself, so the page's keys fit into one row.
    static let look = """
    {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync("@media (max-width: 700px) { #where, #zoom { display: none !important; } header:not(:has(#find:focus-within)):not(:has(#find input:not(:placeholder-shown))) { flex-wrap: nowrap !important; } header .square { min-width: 0; } }");
      document.adoptedStyleSheets.push(sheet);
    }
    """
    private let answer: (String) async -> String
    init(_ answer: @escaping (String) async -> String) { self.answer = answer }

    static func mayAsk(scheme: String, host: String, main: Bool) -> Bool { main && scheme == Pages.scheme && host == Pages.host }

    func userContentController(_ control: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        let from = message.frameInfo
        guard Self.mayAsk(scheme: from.securityOrigin.protocol, host: from.securityOrigin.host, main: from.isMainFrame), message.webView?.url?.scheme == Pages.scheme, let text = message.body as? String else {
            return (nil, "refused")
        }
        return (await answer(text), nil)
    }
}

/// A web view for a page of fnq itself, such as the board.
@MainActor public final class OwnPage: NSObject, WKNavigationDelegate, WKUIDelegate {
    public let view: WKWebView
    /// What the page hands to the app: links of the web, addresses of letters and telephones, files that it has made or got from the core, and texts for the clipboard.
    public enum Gift: Equatable { case link(URL), other(URL), file(Data, name: String), text(String) }
    private let gives: (Gift) -> Void
    private let changed: () -> Void

    /// `changed` is called after the page has changed something in the core.
    public init(root: URL, fnq: Fnq, gives: @escaping (Gift) -> Void, changed: @escaping () -> Void) {
        (self.gives, self.changed) = (gives, changed)
        let c = WKWebViewConfiguration()
        // What the page remembers for itself, such as the board it showed last. Sites have another store.
        c.websiteDataStore = .nonPersistent()
        c.setURLSchemeHandler(Pages(root), forURLScheme: Pages.scheme)
        c.userContentController.addUserScript(WKUserScript(source: Bridge.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        c.userContentController.addUserScript(WKUserScript(source: Bridge.look, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        view = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 700), configuration: c)
        super.init()
        c.userContentController.addScriptMessageHandler(Bridge { [weak self] in await self?.answer($0, fnq) ?? "" }, contentWorld: .page, name: Bridge.name)
        (view.navigationDelegate, view.uiDelegate) = (self, self)
        #if os(iOS)
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.bounces = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        #endif
    }
    private struct Asked: Decodable { let op: String; let url, name, text: String? }
    private func answer(_ text: String, _ fnq: Fnq) async -> String {
        guard let asked = try? JSONDecoder().decode(Asked.self, from: Data(text.utf8)) else { return #"{"error":{"code":"invalid","message":"not a request"}}"# }
        if asked.op == "phone_open" {
            guard let gift = Self.gift(asked.url ?? "", asked.name) else { return #"{"error":{"code":"only_computer","message":""}}"# }
            gives(gift)
            return #"{"ok":null}"#
        }
        if asked.op == "phone_copy" { gives(.text(asked.text ?? "")); return #"{"ok":null}"# }
        let out = await fnq.raw(text)
        if !Self.reads.contains(asked.op) { changed() }
        return out
    }
    /// A link of the web, or a file written as `data:image/png;base64,…`.
    static func gift(_ url: String, _ name: String?) -> Gift? {
        if url.hasPrefix("data:") {
            guard let comma = url.firstIndex(of: ","), url[..<comma].hasSuffix(";base64"), let data = Data(base64Encoded: String(url[url.index(after: comma)...])) else { return nil }
            let kind = url[..<comma].dropFirst(5).prefix { $0 != ";" }
            return .file(data, name: name ?? "fnq." + (UTType(mimeType: String(kind))?.preferredFilenameExtension ?? "bin"))
        }
        guard let to = URL(string: url) else { return nil }
        return Address.isWeb(to) ? .link(to) : ["mailto", "tel"].contains(to.scheme?.lowercased()) ? .other(to) : nil
    }
    private static let reads: Set = ["ping", "folder_list", "board_list", "card_list", "search", "file_get", "shelf_list", "shelf_find", "book_list", "home"]

    /// A page that is open already stays as it is: it hears of every change, and nobody waits for it again.
    public func load(_ path: String, _ query: [String: String] = [:]) {
        let url = Pages.address(path, query)
        // The page writes into its address which board it shows, also after the person chose another one inside it.
        guard view.url != url else { return }
        view.load(URLRequest(url: url))
    }
    /// Tells the page that something happened outside of it.
    public func tell(_ event: [String: Any]) {
        guard let text = try? String(decoding: JSONSerialization.data(withJSONObject: event), as: UTF8.self) else { return }
        view.callAsyncJavaScript("fnqEvent(text)", arguments: ["text": text], in: nil, in: .page)
    }
    /// Whether somebody is in the middle of a text on the page.
    func isWriting() async -> Bool {
        (try? await view.callAsyncJavaScript("const e = document.activeElement; return !!e && (e.isContentEditable || /^(INPUT|TEXTAREA)$/.test(e.tagName))", contentWorld: .defaultClient)) as? Bool ?? false
    }
    public func end() { view.configuration.userContentController.removeAllScriptMessageHandlers(); view.stopLoading() }

    public func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if url.scheme == Pages.scheme, url.host() == Pages.host { return .allow }
        if action.navigationType == .linkActivated, Address.isWeb(url) { gives(.link(url)) }
        return .cancel
    }
    public func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, Address.isWeb(url) { gives(.link(url)) }
        return nil
    }
    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
}
