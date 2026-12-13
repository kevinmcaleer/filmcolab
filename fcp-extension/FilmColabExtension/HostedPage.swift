import SwiftUI
import WebKit

/// A FilmColab web page hosted in the panel (issues #339, #340). The page
/// signs in with the panel's API token from `#token=` in its address, and
/// talks back through the `filmcolab` message handler (the companion page
/// posts `ready` and `seek`). One web view per page is kept, so switching
/// tabs doesn't reload it.
@MainActor
final class HostedPage: NSObject, ObservableObject, WKScriptMessageHandler, WKNavigationDelegate {
    @Published private(set) var isLoading = false
    @Published private(set) var failed = false

    let webView: WKWebView
    private(set) var url: URL?
    var onMessage: ((String, [String: Any]) -> Void)?
    var onLoaded: (() -> Void)?

    override init() {
        let configuration = WKWebViewConfiguration()
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        configuration.userContentController.add(WeakMessageHandler(self), name: "filmcolab")
        webView.navigationDelegate = self
    }

    /// Loads `url` unless it is already showing.
    func show(_ url: URL) {
        guard url != self.url else { return }
        self.url = url
        reload()
    }

    func reload() {
        guard let url else { return }
        failed = false
        webView.load(URLRequest(url: url))
    }

    func clear() {
        url = nil
        webView.loadHTMLString("", baseURL: nil)
    }

    /// Runs a line of script in the page; failures (page not ready) are ignored.
    func run(_ script: String) {
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    nonisolated func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated {
            guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
            onMessage?(type, body)
        }
    }

    nonisolated func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        MainActor.assumeIsolated { isLoading = true }
    }

    nonisolated func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        MainActor.assumeIsolated {
            isLoading = false
            onLoaded?()
        }
    }

    nonisolated func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        MainActor.assumeIsolated { loadFailed(error) }
    }

    nonisolated func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        MainActor.assumeIsolated { loadFailed(error) }
    }

    /// Links that leave the hosted page (the full storyboard, help) open in the
    /// browser: the panel's token only signs in the page it loaded.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        guard navigationAction.navigationType == .linkActivated,
              navigationAction.targetFrame?.isMainFrame ?? true,
              let target = navigationAction.request.url,
              target.path != url?.path else {
            decisionHandler(.allow)
            return
        }
        NSWorkspace.shared.open(target)
        decisionHandler(.cancel)
    }

    private func loadFailed(_ error: Error) {
        isLoading = false
        if (error as NSError).code != NSURLErrorCancelled { failed = true }
    }
}

/// WKUserContentController keeps its handlers alive: this breaks the cycle.
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}

/// Shows a hosted page, with a message if it couldn't load.
struct HostedPageView: View {
    @ObservedObject var page: HostedPage

    var body: some View {
        ZStack {
            WebViewHost(webView: page.webView)
            if page.failed {
                VStack(spacing: 8) {
                    Text("Couldn't load this page")
                        .font(.headline)
                    Text("Check your connection to FilmColab, then try again.")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                    Button("Try again", action: page.reload)
                }
                .padding(24)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(.background)
            } else if page.isLoading {
                ProgressView()
                    .controlSize(.small)
                    .accessibilityLabel("Loading…")
            }
        }
    }
}

private struct WebViewHost: NSViewRepresentable {
    let webView: WKWebView

    func makeNSView(context: Context) -> WKWebView { webView }
    func updateNSView(_ view: WKWebView, context: Context) {}
}
