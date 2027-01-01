import Foundation

/// What a yes to a connector request allows (web/grantscope.ts): the approval is per chat, account and mode for its
/// minutes, so it covers every later call of that kind, not only the call that asked. Shown on the request, with the
/// asking call's fields below it as an example. The same cases as the web and Android: web/grantscope.cases.json
/// (GrantScopeTests); change the three together.
enum GrantScope {
    /// The key and values for tr(): writing (which also reads) or reading only.
    static func of(mode: String?, account: String, minutes: Int) -> (key: String, vars: [String: Any]) {
        (mode == "write" ? "Allows all writes of this chat to {account} for {n} min" : "Allows all reads of this chat from {account} for {n} min",
         ["account": account, "n": minutes])
    }

    /// The line in the app's language.
    static func text(mode: String?, account: String, minutes: Int) -> String {
        let s = of(mode: mode, account: account, minutes: minutes)
        return tr(s.key, s.vars)
    }
}
