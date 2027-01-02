import Foundation

/// Typed text as the app reads it (web/textin.ts, the same rule and cases: web/textin.cases.json, TextInTests). A
/// Chinese, Japanese or Korean keyboard types full-width signs, its own list comma and full stop (、。) and the long
/// vowel mark ー on the minus key. What the person wrote is kept and shown as typed; only a copy is made plain where the
/// app understands text (a command, a number, a trigger).
enum TextIn {
    /// The ASCII form for parsing only: NFKC, then 、 as ",", 。 as "." and ー between two ASCII signs as "-".
    static func plain(_ s: String) -> String {
        s.precomposedStringWithCompatibilityMapping
            .replacingOccurrences(of: "、", with: ",")
            .replacingOccurrences(of: "。", with: ".")
            .replacingOccurrences(of: "(?<=[!-~])ー(?=[!-~])", with: "-", options: .regularExpression)
    }

    /// A number typed in a field ("80", "８０", "１２．５"); nil when it is no plain decimal number.
    static func parseNumber(_ s: String) -> Double? {
        let t = plain(s).trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.range(of: "^[+-]?([0-9]+(\\.[0-9]*)?|\\.[0-9]+)$", options: .regularExpression) != nil else { return nil }
        return Double(t)
    }

    private static let commaGroup = "^(?:[1-9][0-9]{0,2}(?:,[0-9]{3})+|[1-9][0-9]?(?:,[0-9]{2})+,[0-9]{3})$"
    private static let dotGroup = "^[1-9][0-9]{0,2}(?:\\.[0-9]{3})+$"

    /// A non-negative amount typed in a budget or spend limit field ("12.50", "12,50", "1,000", "1,250.50", "1.250,50");
    /// nil when it is not a valid amount.
    static func parseAmount(_ s: String) -> Double? {
        var t = plain(s).trimmingCharacters(in: .whitespacesAndNewlines)
        if t.hasPrefix("$") { t = String(t.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines) }
        guard !t.isEmpty, t.unicodeScalars.allSatisfy({ ($0.value >= 0x30 && $0.value <= 0x39) || $0.value == 0x2e || $0.value == 0x2c }) else { return nil }
        let hasDot = t.contains(".")
        let hasComma = t.contains(",")
        let norm: String
        if !hasDot && !hasComma {
            norm = t
        } else if hasDot && hasComma {
            guard let dot = t.lastIndex(of: "."), let comma = t.lastIndex(of: ",") else { return nil }
            if dot > comma {
                let head = String(t[..<dot])
                let tail = String(t[t.index(after: dot)...])
                guard head.range(of: commaGroup, options: .regularExpression) != nil else { return nil }
                norm = head.replacingOccurrences(of: ",", with: "") + (tail.isEmpty ? "" : ".\(tail)")
            } else {
                let head = String(t[..<comma])
                let tail = String(t[t.index(after: comma)...])
                guard head.range(of: dotGroup, options: .regularExpression) != nil else { return nil }
                norm = head.replacingOccurrences(of: ".", with: "") + (tail.isEmpty ? "" : ".\(tail)")
            }
        } else if hasComma {
            if t.range(of: commaGroup, options: .regularExpression) != nil {
                norm = t.replacingOccurrences(of: ",", with: "")
            } else if t.range(of: "^(?:[0-9]+,[0-9]*|,[0-9]+)$", options: .regularExpression) != nil {
                norm = t.replacingOccurrences(of: ",", with: ".")
            } else {
                return nil
            }
        } else {
            if t.range(of: "^(?:[0-9]+\\.[0-9]*|\\.[0-9]+)$", options: .regularExpression) != nil {
                norm = t
            } else if t.range(of: dotGroup, options: .regularExpression) != nil {
                norm = t.replacingOccurrences(of: ".", with: "")
            } else {
                return nil
            }
        }
        guard let n = Double(norm), n.isFinite else { return nil }
        return n
    }

    /// Scripts written without spaces between words (Chinese, Japanese, Thai, Lao, Khmer, Burmese), as web/textin.ts
    /// UNSPACED: a sign after one of their letters starts a word as it would after a space.
    /// Script_Extensions where ICU knows it (so ー and 々 belong to them), else the scripts with those marks named.
    private static let unspaced: NSRegularExpression = {
        let scx = "[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}]"
        if let re = try? NSRegularExpression(pattern: scx) { return re }
        return try! NSRegularExpression(pattern: "[\\p{Han}\\p{Hiragana}\\p{Katakana}\\p{Thai}\\p{Lao}\\p{Khmer}\\p{Myanmar}\\u3005\\u30fc]")
    }()
    /// JavaScript's `\s` spelled out, for inside a regex character class (web/textin.cases.json "spaces", the same list as
    /// Android's JsSpace). ICU's own `\s` is Unicode White_Space: it takes U+0085 and leaves out U+FEFF.
    static let jsSpace = "\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF"
    private static let spaceOrSign = try! NSRegularExpression(pattern: "[\(jsSpace)\\p{P}]")
    private static let name = "[\\p{L}\\p{M}\\p{N}\\u200c\\u200d_-]"

    private static func matches(_ re: NSRegularExpression, _ s: String) -> Bool {
        re.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) != nil
    }

    /// Whether the sign at UTF-16 offset `i` stands at the start of a word: the start of the text, or after a space, a
    /// punctuation sign or a letter of a script without spaces.
    static func wordStart(_ text: String, _ i: Int) -> Bool {
        guard i > 0 else { return true }
        let ns = text as NSString
        let prev = ns.substring(with: ns.rangeOfComposedCharacterSequence(at: i - 1))
        return matches(spaceOrSign, prev) || matches(unspaced, prev)
    }

    /// A trigger sign ("@" for a folder, ";" for a snippet, also "＠" and "；") typed right before `caret` (a UTF-16
    /// offset) at the start of a word, with up to `max` name letters after it: its UTF-16 offset and what is typed
    /// after it, or nil.
    static func triggerAt(_ text: String, caret: Int, sign: String, max: Int = 40) -> (start: Int, query: String)? {
        let before = (text as NSString).substring(to: caret)
        let ns = before as NSString
        var query = ""
        if max > 0, let re = try? NSRegularExpression(pattern: "\(name){0,\(max)}$"),
           let m = re.firstMatch(in: before, range: NSRange(location: 0, length: ns.length)) {
            query = ns.substring(with: m.range)
        }
        let start = ns.length - (query as NSString).length - 1
        guard start >= 0, plain(ns.substring(with: NSRange(location: start, length: 1))) == sign, wordStart(before, start) else { return nil }
        return (start, query)
    }

    /// The reply box's text as a command draft (web/textin.ts slashDraft): when it starts with a slash as any keyboard
    /// types it ("/", "／", or "・" and "、" before an ASCII name or nothing yet), the text with "/" there and the name
    /// plain; else nil.
    static func slashDraft(_ draft: String) -> String? {
        let head = String(draft.prefix { !$0.isWhitespace })
        guard let first = head.unicodeScalars.first else { return nil }
        let sign = String(first)
        let name = plain(String(head.unicodeScalars.dropFirst()))
        let lead = plain(sign)
        let rest = String(draft.unicodeScalars.dropFirst(head.unicodeScalars.count))
        let asciiName = name.unicodeScalars.allSatisfy { $0.value >= 0x21 && $0.value <= 0x7e }
        guard lead == "/" || ((lead == "・" || sign == "、") && asciiName) else { return nil }
        return "/" + name + rest
    }
}
