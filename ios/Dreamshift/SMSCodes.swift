import AppIntents
import LocalAuthentication
import Security
import SwiftUI
import UserNotifications

/// SMS codes for agents (server/smscode.ts, tool `sms_code`). iOS lets no app read SMS, so a code gets here in one of
/// two ways:
/// 1. A Shortcuts automation (Automation › Message › "Message contains Code / TAN / Bestätigung", Run Immediately)
///    runs `KeepSMSCodeIntent` with the message and its sender. The intent keeps only the code and the sender, on this
///    iPhone, for 10 minutes (`SMSInbox`); nothing leaves the phone.
/// 2. The code field of a request (`textContentType(.oneTimeCode)`): iOS offers the SMS code above the keyboard.
/// Only when an agent asked for a code and the person sends it here with Face ID does the code go to Dreamshift, for
/// that one request (`/api/vault/sms/<id>/approve`, phone listener only).

// MARK: - The code inside a message

/// The code inside an SMS (android vault/Sms.kt SmsCode; both run web/sms.cases.json). The words that name a sign-in
/// code and the currency codes are data, web/sms.words.json (a resource of the app), never this source; without the
/// file nothing is found, like on Android.
///
/// The rule reads the text with every decimal digit of any script as 0–9, every space or line break as one space and a
/// word break inside glued words ("smsTAN", "OTPInput"); a veto word ("promo code") and the code word right after it
/// are left out. A candidate is 4–8 digits (also "123 456" / "123-456") that is no date, time, decimal, phone number,
/// percentage, number after # or masked card or account end (XX4321, **** 4321), and no amount (next to a currency sign
/// or a currency code: 1500 HNL, INR 1500). Each code word takes the candidate nearest to it, before or after (after on
/// a tie); the first such candidate wins (one right before a colon only when no other was taken), else one right after
/// a colon, else the first one. One right before a colon ("Order 123456:") counts only when a code word took it.
enum SMSCode {
    private static let number = try? NSRegularExpression(pattern: #"(?<![\d+#№])(?<!\d[ -])(?<!\d[.,:/])(?<!\p{Sc})(?<!\p{Sc} )(?<![xX*•]{2})(?<![xX*•]{2} )(\d{3,4}[ -]\d{3,4}|\d{4,8})(?!\d)(?![ -]\d)(?![.,:/]\d)(?! ?[%\p{Sc}])"#)
    private static let codeBefore = try? NSRegularExpression(pattern: #"(?<!\p{L})(\p{Lu}{3}) ?$"#)
    private static let codeAfter = try? NSRegularExpression(pattern: #"^ ?(\p{Lu}{3})(?!\p{L})"#)
    private static let space = try? NSRegularExpression(pattern: #"[\t\n\x0B\f\r\x{85}\p{Z}]+"#)
    private static let acronym = try? NSRegularExpression(pattern: #"(\p{Lu})(\p{Lu}\p{Ll}{2})"#)
    private static let camel = try? NSRegularExpression(pattern: #"(\p{Ll})(\p{Lu})"#)

    private struct List: Decodable { var code: [String]; var smsCode: [String]; var veto: [String]; var currencies: [String] }
    private struct Words { var sms: NSRegularExpression; var mask: NSRegularExpression; var currencies: Set<String> }
    private static let words: Words? = {
        guard let url = Bundle.main.url(forResource: "sms.words", withExtension: "json"),
              let data = try? Data(contentsOf: url), let list = try? JSONDecoder().decode(List.self, from: data) else { return nil }
        let sms = pattern(list.code + list.smsCode)
        guard let smsRe = try? NSRegularExpression(pattern: sms, options: .caseInsensitive),
              let mask = try? NSRegularExpression(pattern: pattern(list.veto) + #"(?:[^\p{L}\p{N}]{0,3}"# + sms + ")?", options: .caseInsensitive) else { return nil }
        return Words(sms: smsRe, mask: mask, currencies: Set(list.currencies))
    }()

    /// One entry of the word file as a pattern: `*` any letters, a space up to three other characters.
    private static func part(_ c: Character) -> String {
        switch c {
        case "*": return #"\p{L}*"#
        case " ": return #"[^\p{L}\p{N}]{0,3}"#
        default: return String(c)
        }
    }

    /// A list of the word file as one pattern of whole words.
    private static func pattern(_ list: [String]) -> String {
        let entries: [String] = list.map { entry in entry.map(part).joined() }
        return #"(?<!\p{L})(?:"# + entries.joined(separator: "|") + #")(?!\p{L})"#
    }

    /// Every decimal digit of any script as 0–9.
    private static func digits(_ s: String) -> String {
        var out = String.UnicodeScalarView()
        for u in s.unicodeScalars {
            if u.properties.numericType == .decimal, let v = u.properties.numericValue { out.append(contentsOf: String(Int(v)).unicodeScalars) } else { out.append(u) }
        }
        return String(out)
    }

    private static func replace(_ re: NSRegularExpression?, _ s: String, _ with: String) -> String {
        re?.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: with) ?? s
    }

    private static func read(_ text: String) -> String {
        let t = replace(space, digits(text), " ").trimmingCharacters(in: CharacterSet(charactersIn: " "))
        return replace(camel, replace(acronym, t, "$1 $2"), "$1 $2")
    }

    private struct Num { var code: String; var start: Int; var end: Int; var colon: Int }

    static func extract(_ text: String) -> String? {
        guard let number, let codeBefore, let codeAfter, let words else { return nil }
        let t = replace(words.mask, read(text), ";"), ns = t as NSString
        let all = NSRange(location: 0, length: ns.length)
        func currency(_ re: NSRegularExpression, _ s: String) -> Bool {
            let n = s as NSString
            guard let m = re.firstMatch(in: s, range: NSRange(location: 0, length: n.length)) else { return false }
            return words.currencies.contains(n.substring(with: m.range(at: 1)))
        }
        let blank = CharacterSet(charactersIn: " ")
        var nums: [Num] = []
        for m in number.matches(in: t, range: all) {
            let c = clean(ns.substring(with: m.range(at: 1)))
            let before = ns.substring(to: m.range.location), after = ns.substring(from: m.range.location + m.range.length)
            if !(4 ... 8).contains(c.count) || currency(codeBefore, before) || currency(codeAfter, after) { continue }
            // 2: right after a colon, 0: right before one, 1: else.
            var colon = 1
            if before.trimmingCharacters(in: blank).hasSuffix(":") { colon = 2 } else if after.trimmingCharacters(in: blank).hasPrefix(":") { colon = 0 }
            nums.append(Num(code: c, start: m.range.location, end: m.range.location + m.range.length, colon: colon))
        }
        var taken = Set<Int>()
        for k in words.sms.matches(in: t, range: all) {
            let kEnd = k.range.location + k.range.length
            let a = nums.firstIndex { $0.start >= kEnd }, b = nums.lastIndex { $0.end <= k.range.location }
            let toA = a.map { nums[$0].start - kEnd } ?? Int.max, toB = b.map { k.range.location - nums[$0].end } ?? Int.max
            if let a, toA <= toB { taken.insert(a) } else if let b { taken.insert(b) }
        }
        var best: String?
        var top = 0
        for (i, n) in nums.enumerated() {
            var score = n.colon
            if taken.contains(i) { score = n.colon == 0 ? 3 : 4 }
            if score > top { best = n.code; top = score }
        }
        return best
    }

    /// A code as typed or found: its letters and digits (0–9).
    static func clean(_ s: String) -> String {
        let letters: Set<Unicode.GeneralCategory> = [.uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter]
        return String(String.UnicodeScalarView(digits(s).unicodeScalars.filter { ("0" ... "9").contains($0) || letters.contains($0.properties.generalCategory) }))
    }
}

// MARK: - Kept codes (this iPhone only, 10 minutes)

struct KeptCode: Codable, Equatable {
    var code: String
    var sender: String?
    var at: Date
}

/// The codes the automation handed over, in the Keychain of this device only (readable after the first unlock, so the
/// intent can write while the phone is locked), never synced, gone after 10 minutes or once sent.
enum SMSInbox {
    static let keep: TimeInterval = 10 * 60
    private static let service = "dev.taskdesk.sms", account = "codes"

    static func all(now: Date = Date()) -> [KeptCode] {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account, kSecReturnData as String: true]
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data,
              let list = try? JSONDecoder().decode([KeptCode].self, from: d) else { return [] }
        return list.filter { now.timeIntervalSince($0.at) < keep }.sorted { $0.at > $1.at }
    }

    static func add(_ c: KeptCode) {
        save(Array(([c] + all()).prefix(5)))
    }

    static func remove(_ code: String) { save(all().filter { $0.code != code }) }

    /// The newest code that came after the request (or up to 2 min before it: the agent asks right after the SMS).
    static func newest(after: Date) -> KeptCode? { all().first { $0.at > after.addingTimeInterval(-120) } }

    private static func save(_ list: [KeptCode]) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
        SecItemDelete(base as CFDictionary)
        guard !list.isEmpty, let d = try? JSONEncoder().encode(list) else { return }
        var add = base
        add[kSecValueData as String] = d
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }
}

// MARK: - The intent the Shortcuts automation runs

// Kept minimal on purpose: with a description, parameter descriptions, a parameter summary or isDiscoverable,
// Xcode Cloud's "Preparing build for App Store Connect" step fails (Xcode 27.2, 01.12.2026, builds 1194–1199).
struct KeepSMSCodeIntent: AppIntent {
    static var title: LocalizedStringResource = "Keep SMS Code for Dreamshift" // i18n-ignore: the name the setup steps point to
    static var openAppWhenRun = false

    @Parameter(title: "Message") // i18n-ignore: AppIntent metadata (LocalizedStringResource)
    var message: String

    @Parameter(title: "Sender") // i18n-ignore: AppIntent metadata (LocalizedStringResource)
    var sender: String?

    func perform() async throws -> some IntentResult {
        guard let code = SMSCode.extract(message) else { return .result() }
        let from = sender?.trimmingCharacters(in: .whitespacesAndNewlines)
        SMSInbox.add(KeptCode(code: code, sender: from?.isEmpty == false ? from : nil, at: Date()))
        await Self.tellIfAsked(from: from)
        return .result()
    }

    /// An agent waits for a code right now: a notification that opens the request (one tap + Face ID). Nothing about
    /// the code goes to Dreamshift here; it only reads its open requests.
    private static func tellIfAsked(from: String?) async {
        guard let pairing = Pairing.load(), let data = try? await API(pairing: pairing).send("/api/vault", timeout: 8),
              let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let open = (o["sms"] as? [[String: Any]])?.first(where: { $0["state"] as? String == "pending" }) else { return }
        let c = UNMutableNotificationContent()
        c.title = tr("Send the SMS code to {site}?", ["site": open["site"] as? String ?? tr("the agent")])
        c.body = (from.map { tr("From {sender}.", ["sender": $0]) + " " } ?? "") + (open["reason"] as? String ?? "")
        c.sound = .default
        c.interruptionLevel = .timeSensitive
        c.userInfo = ["open": "vault"]
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "sms-\(open["id"] as? String ?? "")", content: c, trigger: nil))
    }
}

// MARK: - Requests on the Passwords page

struct SMSRequest: Codable, Identifiable {
    var id: String
    var taskId: String
    var taskTitle: String
    var reason: String
    var site: String
    var host: String
    var from: String?
    var state: String
    var createdAt: Double
    var decidedAt: Double?
    var sender: String?
    var until: Double
}

/// The open SMS code requests (code field + Send with Face ID / Deny), the last ones, and how to set up the automation.
struct SMSSections: View {
    @EnvironmentObject var store: Store
    let requests: [SMSRequest]
    let reload: () async -> Void
    @State private var codes: [String: String] = [:]
    @State private var senders: [String: String] = [:]
    @State private var auto: Set<String> = []
    @State private var busy: String?
    @State private var note: (ok: Bool, text: String)?
    @State private var showSetup = false
    @FocusState private var focus: String?

    var body: some View {
        let open = requests.filter { $0.state == "pending" }
        if !open.isEmpty {
            Section {
                ForEach(open) { r in row(r) }
                if let note { ResultLabel(text: note.text, ok: note.ok) }
            } header: { Text(tr("Asks for an SMS code")) } footer: {
                Text(tr("The code goes to Dreamshift only for this request, once, and is typed into the agent's tab; the agent never sees it."))
            }
        }
        Section {
            let past = requests.filter { $0.state != "pending" }.prefix(5)
            ForEach(Array(past)) { r in
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(r.site): \(stateText(r))").font(.subheadline) // i18n-ignore
                    Text("\(r.taskTitle) · \(Date(timeIntervalSince1970: r.createdAt / 1000).formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(L10n.shared.locale)))").font(.caption).foregroundStyle(.secondary) // i18n-ignore
                }
            }
            Button { showSetup.toggle() } label: { Label(showSetup ? tr("Hide the setup") : tr("Set up the Shortcuts automation"), systemImage: "gearshape.2") }
            if showSetup { setup }
        } header: { Text(tr("SMS codes")) } footer: {
            Text(tr("Agents can ask for a code that comes by SMS (smsTAN, bank TAN, sign-in code). With the automation the code is ready here when you open the request; without it, tap the code iOS suggests above the keyboard."))
        }
        .onAppear { fill(open) }
        .onChange(of: requests.map(\.id)) { _, _ in fill(requests.filter { $0.state == "pending" }) }
        // A code the automation keeps while this page is open (the intent runs in the app): into the field at once.
        .onReceive(Timer.publish(every: 1.5, on: .main, in: .common).autoconnect()) { _ in fill(requests.filter { $0.state == "pending" }) }
    }

    private var setup: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(tr("1. Shortcuts › Automation › + › Message."))
            Text(tr("2. Message Contains: Code. Choose Run Immediately, then Next. (Add one more automation each for TAN and Bestätigung.)"))
            Text(tr("3. New Blank Automation › add the action “Keep SMS Code for Dreamshift”."))
            Text(tr("4. Message: Shortcut Input › Content. Sender: Shortcut Input › Sender. Done."))
            Text(tr("The code stays on this phone for 10 minutes and goes to Dreamshift only when you send it here with {biometry}.", ["biometry": Biometry.name])).foregroundStyle(.secondary)
        }
        .font(.footnote)
    }

    private func row(_ r: SMSRequest) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(tr("Code for {site}", ["site": r.site])).font(.subheadline.weight(.semibold))
            Text(r.reason).font(.subheadline)
            Text(r.taskTitle + (r.from.map { " · " + tr("SMS from {sender}", ["sender": $0]) } ?? "")).font(.caption).foregroundStyle(.secondary) // i18n-ignore
            if let s = senders[r.id] { Label(tr("From the SMS of {sender}", ["sender": s]), systemImage: "message").font(.caption).foregroundStyle(.secondary) }
            TextField(tr("Code from the SMS"), text: Binding(get: { codes[r.id] ?? "" }, set: { codes[r.id] = $0; auto.remove(r.id) }))
                .textContentType(.oneTimeCode)
                .keyboardType(.numberPad)
                .font(.title3.monospacedDigit())
                .focused($focus, equals: r.id)
                .padding(8)
                .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 8))
            HStack {
                Button {
                    Task { await approve(r) }
                } label: {
                    Label(tr("Send with {biometry}", ["biometry": Biometry.name]), systemImage: Biometry.name == "Touch ID" ? "touchid" : "faceid")
                }
                .buttonStyle(InkButtonStyle())
                .shimmer(busy == r.id)
                .disabled(busy != nil || SMSCode.clean(codes[r.id] ?? "").count < 3)
                Spacer()
                Button(tr("Deny"), role: .destructive) { Task { await deny(r) } }.buttonStyle(.bordered).disabled(busy != nil)
            }
        }
        .padding(.vertical, 4)
    }

    /// Prefills each open request with the newest kept code; with none, the field gets the keyboard (iOS suggestion).
    private func fill(_ open: [SMSRequest]) {
        for r in open where (codes[r.id] ?? "").isEmpty {
            if let k = SMSInbox.newest(after: Date(timeIntervalSince1970: r.createdAt / 1000)) {
                codes[r.id] = k.code
                if let s = k.sender { senders[r.id] = s }
                auto.insert(r.id)
            }
        }
        if focus == nil, let first = open.first(where: { (codes[$0.id] ?? "").isEmpty }) { focus = first.id }
    }

    private func approve(_ r: SMSRequest) async {
        guard let api = store.api else { return }
        let code = SMSCode.clean(codes[r.id] ?? "")
        busy = r.id
        defer { busy = nil }
        guard let n = await ApproveActions.sms(api: api, r, code: code, typed: !auto.contains(r.id), sender: senders[r.id]) else { return }
        Haptics.decided(ok: n.ok)
        if n.ok { codes[r.id] = nil }
        note = n
        await reload()
    }

    private func deny(_ r: SMSRequest) async {
        guard let api = store.api else { return }
        do { _ = try await api.send("/api/vault/sms/\(r.id)/deny", method: "POST", body: [:], timeout: 20) } catch { note = (false, error.localizedDescription) }
        await reload()
    }

    private func stateText(_ r: SMSRequest) -> String {
        switch r.state {
        case "approved": return r.sender.map { tr("sent (SMS from {sender}), waits to be typed", ["sender": $0]) } ?? tr("sent, waits to be typed")
        case "used": return tr("sent and typed")
        case "denied": return tr("denied")
        default: return tr("ran out")
        }
    }
}
