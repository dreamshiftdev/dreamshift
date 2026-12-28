import Foundation

/// Where a page of a task's files (`/local-browser/<token>/…`, legacy `/preview/<token>/…`) may go: the same rule as
/// electron/pagenav.cjs, the reference, with the same cases (web/pagenav.cases.json; PageNavTests runs every one, the
/// Android app's PageNav.kt too). Pure, no UI: PreviewWeb (LocalBrowser.swift) acts on it.
///
/// A page reads the files of its folder, so it stays at its own address: a navigation within the same
/// `/local-browser/<token>/` on the same server stays in the view, and so do about:, blob: and data: (nothing leaves
/// the phone). Anywhere else opens only on a person's own tap, outside the view, like any link; without one (a script,
/// a refresh, a page's own redirect) it goes nowhere.
enum PageNav {
    enum Verdict: String {
        /// It loads where it is.
        case stay
        /// It opens outside the view, like a tapped link.
        case outside
        /// It goes nowhere.
        case block
        /// The page showing is no page of a task's files: this rule says nothing, the view goes on as before.
        case other
    }

    /// `page`: the address of the page that shows now; `to`: where it goes; `click`: a person's own tap.
    static func decide(page: URL?, to: URL?, click: Bool) -> Verdict {
        guard let own = scope(of: page) else { return .other }
        guard let to, let toScheme = to.scheme?.lowercased() else { return .block }
        if toScheme == "about" || toScheme == "blob" || toScheme == "data" { return .stay }
        if let page, sameOrigin(page, to), path(of: to).hasPrefix(own) { return .stay }
        return click ? .outside : .block
    }

    /// The `/local-browser/<token>/` (or `/preview/<token>/`) part of a page's address; nil when the page is no page
    /// of a task's files (not http or https, or another path).
    static func scope(of page: URL?) -> String? {
        guard let page, let scheme = page.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return nil }
        let p = path(of: page)
        for start in ["/local-browser/", "/preview/"] where p.hasPrefix(start) {
            let rest = p.dropFirst(start.count)
            guard let slash = rest.firstIndex(of: "/") else { return nil }
            let token = rest[..<slash]
            guard (16 ... 40).contains(token.count), token.unicodeScalars.allSatisfy(isTokenChar) else { return nil }
            return start + String(token) + "/"
        }
        return nil
    }

    /// The characters of a token: letters, digits, `_` and `-` (ASCII only, as `[\w-]` in the reference).
    private static func isTokenChar(_ c: Unicode.Scalar) -> Bool {
        ("a" ... "z").contains(c) || ("A" ... "Z").contains(c) || ("0" ... "9").contains(c) || c == "_" || c == "-"
    }

    /// A browser's origin: the same scheme, the host in any case, the same port with the scheme's own written out.
    private static func sameOrigin(_ a: URL, _ b: URL) -> Bool {
        guard let sa = a.scheme?.lowercased(), sa == b.scheme?.lowercased(), let ha = a.host?.lowercased(),
              let hb = b.host?.lowercased(), ha == hb else { return false }
        return port(a, sa) == port(b, sa)
    }

    private static func port(_ u: URL, _ scheme: String) -> Int? {
        if let p = u.port { return p }
        switch scheme {
        case "http": return 80
        case "https": return 443
        default: return nil
        }
    }

    /// The path as a browser keeps it: percent-encoded, with its `.` and `..` segments resolved (also written as
    /// `%2e`), so a path that climbs out of its token compares as where it really lands. Swift's URL keeps them.
    static func path(of u: URL) -> String {
        let raw = URLComponents(url: u, resolvingAgainstBaseURL: true)?.percentEncodedPath ?? u.path
        let segs = Array(raw.split(separator: "/", omittingEmptySubsequences: false).dropFirst(raw.hasPrefix("/") ? 1 : 0))
        var out: [Substring] = []
        for (i, s) in segs.enumerated() {
            let last = i == segs.count - 1
            switch s.lowercased() {
            case ".", "%2e":
                if last { out.append("") }
            case "..", ".%2e", "%2e.", "%2e%2e":
                if !out.isEmpty { out.removeLast() }
                if last { out.append("") }
            default:
                out.append(s)
            }
        }
        return "/" + out.joined(separator: "/")
    }
}
