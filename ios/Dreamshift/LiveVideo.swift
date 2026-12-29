import SwiftUI
import WebKit

/// The live view as video (WebRTC). The server browser's Chrome captures the viewed tab and sends it (server/livevideo.ts);
/// a small invisible WebKit view is the receiving end (WebKit has WebRTC built in, H.264 decoded in hardware). Offer,
/// answer and ICE candidates go over the live view's WebSocket ({t:"rtc"}). Touches never reach this view: the stage's
/// gestures stay native, only the picture comes from here.
@MainActor
final class LiveVideoPeer: NSObject, WKScriptMessageHandler {
    let webView: WKWebView
    /// A message for the server ({sdp} or {candidate}); the caller adds "t": "rtc".
    var toServer: (([String: Any]) -> Void)?
    /// The video plays (true) or stopped (false).
    var onPlaying: ((Bool) -> Void)?
    private var ready = false
    private var pending: [String] = []
    private var onReady: (() -> Void)?

    override init() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .nonPersistent()
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        config.userContentController.add(WeakHandler(self), name: "rtc")
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.isScrollEnabled = false
        webView.isUserInteractionEnabled = false
    }

    /// A fresh peer connection (a new socket); `ready` runs once the page can take the server's offer, and again when the
    /// page starts over after a drop.
    func restart(ready: @escaping () -> Void) {
        self.ready = false
        pending = []
        onReady = ready
        onPlaying?(false)
        // A secure origin: WebRTC needs one. Nothing is loaded from it.
        webView.loadHTMLString(Self.page, baseURL: URL(string: "https://taskdesk.invalid/"))
    }

    func stop() {
        ready = false
        pending = []
        onReady = nil
        webView.loadHTMLString("", baseURL: nil)
    }

    /// The server's offer or ICE candidate (the whole {t:"rtc", …} message as JSON).
    func signal(_ json: String) {
        guard ready else { pending.append(json); return }
        webView.evaluateJavaScript("onSignal(\(json))", completionHandler: nil)
    }

    nonisolated func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let text = message.body as? String, let data = text.data(using: .utf8),
              let m = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        Task { @MainActor in self.handle(m) }
    }

    private func handle(_ m: [String: Any]) {
        if m["ready"] as? Bool == true {
            ready = true
            onReady?()
            for p in pending { signal(p) }
            pending = []
        } else if m["restart"] as? Bool == true, ready {
            // The connection dropped and the page made a new one: ask the server for its offer again.
            onReady?()
        } else if let playing = m["playing"] as? Bool {
            onPlaying?(playing)
        } else if m["sdp"] != nil || m["candidate"] != nil {
            toServer?(m)
        }
    }

    /// web/livevideo.html, the same page Android loads; it holds the reconnect rule of the web (web/videoretry.ts).
    private static let page = Bundle.main.url(forResource: "livevideo", withExtension: "html")
        .flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
}

/// WKUserContentController keeps its handler strongly; this breaks the cycle.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: (any WKScriptMessageHandler)?
    init(_ target: any WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { target?.userContentController(c, didReceive: m) }
}

/// The video in the stage, at the picture's place and size (zoom included).
struct LiveVideoView: UIViewRepresentable {
    let peer: LiveVideoPeer
    func makeUIView(context: Context) -> WKWebView { peer.webView }
    func updateUIView(_ v: WKWebView, context: Context) {}
}
