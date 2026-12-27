import FnqKit
import Foundation
import Observation
import WebKit

/// What a page asks the person.
public struct Question: Identifiable {
    public enum Kind { case alert, confirm, prompt(String), leave(URL) }
    public let id = UUID()
    public let site: String
    public let text: String
    public let kind: Kind
    /// `nil` is "no". It has to be called once.
    public let answer: (String?) -> Void
}

/// What the browser around a page does for it.
@MainActor public protocol WebHost: AnyObject {
    func pageChanged(_ page: SitePage)
    func pageVisited(_ page: SitePage)
    func pageAsks(_ page: SitePage, _ question: Question)
    func pageOpens(_ page: SitePage, _ configuration: WKWebViewConfiguration, _ url: URL?) -> WKWebView?
    func pageCloses(_ page: SitePage)
    func pageDownloads(_ page: SitePage, _ download: WKDownload)
    func pageSends(_ text: String, to action: SelectedAction, from page: SitePage)
}
public enum SelectedAction { case board, search }

/// One tab as WebKit sees it.
@MainActor @Observable public final class SitePage: NSObject {
    public let id: String
    public let isPrivate: Bool
    @ObservationIgnored public private(set) var view: WebView!
    @ObservationIgnored public weak var host: WebHost?
    @ObservationIgnored private let shield: Shield
    @ObservationIgnored private var watching: [NSKeyValueObservation] = []

    public private(set) var url: URL?
    public private(set) var title = ""
    public private(set) var progress = 0.0
    public private(set) var isLoading = false
    public private(set) var canGoBack = false
    public private(set) var canGoForward = false
    /// `failOffline` and the like, to be shown in the place of the page.
    public private(set) var problem: String?
    /// The address that did not open.
    public private(set) var wanted: URL?
    public var blocked: Int { stopped.count }
    private var stopped: Set<String> = []
    @ObservationIgnored private var gone = false

    public init(id: String, isPrivate: Bool, configuration: WKWebViewConfiguration, shield: Shield) {
        (self.id, self.isPrivate, self.shield) = (id, isPrivate, shield)
        super.init()
        // Never the one of the page that opened this: its handlers belong to that page.
        configuration.userContentController = WKUserContentController()
        Watch.put(into: configuration.userContentController, for: self)
        shield.dress(configuration.userContentController, for: nil)
        view = WebView(frame: CGRect(x: 0, y: 0, width: 390, height: 700), configuration: configuration)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
        view.onSelected = { [weak self] action in self?.send(action) }
        #if os(iOS)
        view.isFindInteractionEnabled = true
        #endif
        let changed: @MainActor @Sendable () -> Void = { [weak self] in self?.read() }
        watching = [
            view.observe(\.url) { _, _ in MainActor.assumeIsolated(changed) }, view.observe(\.title) { _, _ in MainActor.assumeIsolated(changed) },
            view.observe(\.estimatedProgress) { _, _ in MainActor.assumeIsolated(changed) }, view.observe(\.isLoading) { _, _ in MainActor.assumeIsolated(changed) },
            view.observe(\.canGoBack) { _, _ in MainActor.assumeIsolated(changed) }, view.observe(\.canGoForward) { _, _ in MainActor.assumeIsolated(changed) },
        ]
    }

    /// Like Safari's, so that sites neither break nor tell this browser from the many others.
    public static func configuration(store: WKWebsiteDataStore) -> WKWebViewConfiguration {
        let c = WKWebViewConfiguration()
        c.websiteDataStore = store
        // It would ask Google through Apple about pages. The app speaks only to sites that the person opens.
        c.preferences.isFraudulentWebsiteWarningEnabled = false
        #if os(iOS)
        c.allowsInlineMediaPlayback = true
        c.dataDetectorTypes = []
        c.applicationNameForUserAgent = "Version/\(UIDevice.current.systemVersion) Mobile/15E148 Safari/604.1"
        #endif
        return c
    }

    private func read() {
        (url, title, progress, isLoading, canGoBack, canGoForward) = (view.url ?? url, view.title ?? "", view.estimatedProgress, view.isLoading, view.canGoBack, view.canGoForward)
        host?.pageChanged(self)
    }
    public func load(_ url: URL) {
        guard Address.isWeb(url) else { return }
        (problem, wanted, self.url) = (nil, url, url)
        // Dark until the first page is there. After that a page without a background of its own needs the white one it was made for.
        if view.url == nil { fill(false) }
        view.load(URLRequest(url: url))
    }
    public func reload() { if let wanted, problem != nil || view.url == nil { load(wanted) } else { view.reload() } }
    private func fill(_ white: Bool) {
        #if os(iOS)
        view.isOpaque = white
        #endif
    }
    func find() {
        #if os(iOS)
        view.findInteraction?.presentFindNavigator(showingReplace: false)
        #endif
    }
    /// Someone looks at the page again.
    func wake() { if gone { gone = false; view.reload() } }
    public func goBack() { problem = nil; view.goBack() }
    public func goForward() { problem = nil; view.goForward() }
    public func end() {
        watching = []
        (view.navigationDelegate, view.uiDelegate) = (nil, nil)
        view.stopLoading()
        view.configuration.userContentController.removeAllScriptMessageHandlers()
    }

    /* ---------- selected text ---------- */

    /// The text that is selected in the page or in one of its fields, but never in one for a password.
    public func selected() async -> String {
        let script = """
        const field = document.activeElement;
        if (field?.tagName === "INPUT" && field.type === "password") return "";
        if (field && ["TEXTAREA", "INPUT"].includes(field.tagName) && field.selectionStart !== null) {
          const text = field.value.slice(field.selectionStart, field.selectionEnd);
          if (text) return text;
        }
        return String(getSelection());
        """
        let text = try? await view.callAsyncJavaScript(script, contentWorld: Watch.world) as? String
        return String((text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(50_000))
    }
    private func send(_ action: SelectedAction) {
        Task { let text = await selected(); if !text.isEmpty { host?.pageSends(text, to: action, from: self) } }
    }

    /* ---------- the shield ---------- */

    func failed(_ address: String, _ kind: Rule.Kind) {
        let page = view.url
        Task {
            guard stopped.count < 5_000, await shield.blocked(address, kind, on: page), page == view.url else { return }
            stopped.insert(address)
        }
    }
}

/// Offers "to the board" next to the selected text.
public final class WebView: WKWebView {
    var onSelected: ((SelectedAction) -> Void)?
    #if os(iOS)
    var words = Words()
    public override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        guard builder.system == .context else { return }
        let board = UIAction(title: words("toBoard")) { [weak self] _ in self?.onSelected?(.board) }
        let search = UIAction(title: words("searchSelected")) { [weak self] _ in self?.onSelected?(.search) }
        builder.insertSibling(UIMenu(options: .displayInline, children: [board]), beforeMenu: .standardEdit)
        builder.insertSibling(UIMenu(options: .displayInline, children: [search]), afterMenu: .standardEdit)
        // Apple's own look-up and search would leave the app.
        builder.remove(menu: .lookup)
    }
    #endif
}

extension SitePage: WKNavigationDelegate {
    public func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, preferences: WKWebpagePreferences) async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
        guard let url = action.request.url, let scheme = url.scheme?.lowercased() else { return (.cancel, preferences) }
        let main = action.targetFrame?.isMainFrame ?? true
        if action.shouldPerformDownload { return (["http", "https", "blob", "data"].contains(scheme) ? .download : .cancel, preferences) }
        guard main else { return (["http", "https", "about", "data", "blob"].contains(scheme) ? .allow : .cancel, preferences) }
        switch scheme {
        case "http", "https":
            // In a private tab a link must not wake the app of a site, which would know the person.
            if isPrivate, action.navigationType == .linkActivated, action.targetFrame != nil, action.request.httpMethod == "GET" {
                webView.load(action.request)
                return (.cancel, preferences)
            }
            if action.targetFrame != nil { shield.dress(webView.configuration.userContentController, for: url.host()) }
            return (.allow, preferences)
        case "about": return (.allow, preferences)
        case "blob": return (action.navigationType == .linkActivated ? .download : .cancel, preferences)
        // fnq's own pages, files and scripts are nothing that a site may open.
        case "fnq", "fnq-page", "file", "javascript", "data": return (.cancel, preferences)
        default:
            let site = Address.shown(webView.url)
            host?.pageAsks(self, Question(site: site, text: String(url.absoluteString.prefix(120)), kind: .leave(url)) { _ in })
            return (.cancel, preferences)
        }
    }
    public func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        let kept = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") ?? false
        return kept && response.isForMainFrame || !response.canShowMIMEType ? .download : .allow
    }
    public func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { host?.pageDownloads(self, download) }
    public func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { host?.pageDownloads(self, download) }

    public func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { problem = nil }
    public func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { fill(true); stopped = []; wanted = webView.url; read() }
    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { read(); host?.pageVisited(self) }
    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail(error) }
    public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { fail(error) }
    private func fail(_ error: Error) {
        let e = error as NSError
        // Another address was opened meanwhile, or the page became a download.
        if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled || e.domain == "WebKitErrorDomain" && e.code == 102 { return }
        if let url = e.userInfo[NSURLErrorFailingURLErrorKey] as? URL { (wanted, self.url) = (url, url) }
        problem = switch e.code {
        case NSURLErrorNotConnectedToInternet, NSURLErrorDataNotAllowed, NSURLErrorNetworkConnectionLost: "failOffline"
        case NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost, NSURLErrorDNSLookupFailed: "failHost"
        case NSURLErrorServerCertificateUntrusted, NSURLErrorServerCertificateHasBadDate, NSURLErrorServerCertificateHasUnknownRoot, NSURLErrorServerCertificateNotYetValid, NSURLErrorSecureConnectionFailed, NSURLErrorAppTransportSecurityRequiresSecureConnection: "failTls"
        case NSURLErrorTimedOut: "failTime"
        default: "failOther"
        }
        host?.pageChanged(self)
    }
    /// The system took the memory of this page away. One that nobody sees waits, or all of them would ask for memory again at once.
    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { if webView.window == nil { gone = true } else { reload() } }
}

extension SitePage: WKUIDelegate {
    public func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        let url = action.request.url
        guard url == nil || url?.absoluteString == "" || url?.scheme == "about" || Address.isWeb(url) else { return nil }
        return host?.pageOpens(self, configuration, url)
    }
    public func webViewDidClose(_ webView: WKWebView) { host?.pageCloses(self) }
    private func ask(_ frame: WKFrameInfo, _ text: String, _ kind: Question.Kind) async -> String? {
        guard let host else { return nil }
        let origin = frame.securityOrigin
        return await withCheckedContinuation { done in
            host.pageAsks(self, Question(site: origin.host, text: String(text.prefix(1000)), kind: kind) { done.resume(returning: $0) })
        }
    }
    public func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async { _ = await ask(frame, message, .alert) }
    public func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool { await ask(frame, message, .confirm) != nil }
    public func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo) async -> String? {
        await ask(frame, prompt, .prompt(defaultText ?? ""))
    }
}
