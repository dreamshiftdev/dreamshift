import Combine
import SwiftUI
import UIKit

/// The approval popup, like a bank app's TAN approval: every request that waits for Face ID (a protected connector,
/// a website login, a card payment, a change in 1Password, an SMS code, your Mac) pops up over whatever is on screen,
/// one at a time, with what it is, who asks and why, and two big buttons: Approve with Face ID and Deny. It opens
/// from the request's push, when the app comes to the front, and while the app is open. "Later" hides that request
/// here; it stays on Settings › Passwords and keys / Your computer until it is decided or runs out. The decisions run the same code
/// as those pages (ApproveActions.swift).
@MainActor
final class ApprovalCenter: ObservableObject {
    static let shared = ApprovalCenter()

    /// The open requests, oldest kind first; the popup shows the first one not put off with Later.
    @Published private(set) var items: [PendingApproval] = []
    @Published private(set) var later: Set<String> = []
    /// The last decision, shown in the popup for a moment (then the next request, or the popup closes). A failure stays
    /// until the person picks Try again or Later.
    @Published var result: (id: String, note: ApproveActions.Note, denied: Bool, failed: PendingApproval?)?
    private var window: UIWindow?
    private var poll: AnyCancellable?
    private var loading = false
    /// The last answer of GET /api/vault as it came (JSON): the one copy every reader of the open requests uses (the
    /// popup here, a task's ApprovalsCard, Push.checkVault), so only this poll asks the server.
    @Published private(set) var vault: Data?
    /// Its ETag (an unchanged answer is a 304, server mobile.ts) and when it was last asked.
    private var vaultEtag: String?
    private var loadedAt: Date?
    /// The server `items` came from: a decision goes only there. `round` counts `reset()`s, so an answer that was under
    /// way during a server switch (also there and back) never shows.
    private var source: Pairing?
    private var round = 0

    var shown: [PendingApproval] { items.filter { !later.contains($0.id) } }

    /// Polls while the app is in front, so a request also pops up without its push (push off, or no push key).
    func start() {
        #if DEBUG
        // Simulator shots: `-demoApproval login|card|mac|sms|connector` shows that request with demo data.
        if let k = UserDefaults.standard.string(forKey: "demoApproval") {
            items = Self.demo(k)
            source = Pairing.load()
            update()
            return
        }
        #endif
        guard poll == nil else { return }
        poll = Timer.publish(every: 6, on: .main, in: .common).autoconnect().sink { [weak self] _ in Task { @MainActor in await self?.refresh() } }
        Task { await refresh() }
    }

    func stop() {
        poll = nil
    }

    /// Another server became current (Store.connect), or the last one went: nothing of the old server's requests stays.
    func reset() {
        round += 1
        source = nil
        vaultEtag = nil
        loadedAt = nil
        if vault != nil { vault = nil }
        if !items.isEmpty { items = [] }
        if !later.isEmpty { later = [] }
        if result != nil { result = nil }
        update()
    }

    /// Reads the open requests from Taskdesk and shows or hides the popup. `force`: a push or a tap asked for it, so a
    /// request put off with Later comes back.
    func refresh(force: Bool = false) async {
        #if DEBUG
        if UserDefaults.standard.string(forKey: "demoApproval") != nil { return }
        #endif
        // `loading` is set before the request: a poll while one is under way is skipped (a push or a tap still goes).
        guard force || !loading, let pairing = Pairing.load() else { return }
        loading = true
        defer { loading = false }
        // A forced read takes the whole answer: a request put off with Later comes back even when nothing changed.
        let asked = round
        guard let r = try? await API(pairing: pairing).exchange("/api/vault", timeout: 10, ifNoneMatch: force ? nil : vaultEtag) else { return }
        // Another server became current while this read ran (Store.connect → reset): its requests are not this server's.
        guard Self.fits(asked: pairing, round: asked, current: Pairing.load(), now: round) else { return }
        loadedAt = Date()
        vaultEtag = r.etag
        if r.notModified { return }
        let data = r.data
        if vault != data { vault = data }
        let page = try? JSONDecoder().decode(VaultPage.self, from: data)
        let logins = (try? JSONDecoder().decode(LoginsEnvelope.self, from: data))?.logins
        if let logins { ItemVaults.learn(logins) }
        var list: [PendingApproval] = []
        for g in page?.mac?.grants ?? [] where g.state == "pending" { list.append(.mac(g)) }
        if let logins { for g in logins.grants where g.state == "pending" { list.append(.login(g, logins)) } }
        if let page { for g in page.grants where g.state == "pending" { list.append(.connector(g, page)) } }
        for r in page?.sms ?? [] where r.state == "pending" { list.append(.sms(r)) }
        if force { later.removeAll() }
        later.formIntersection(list.map(\.id))
        // A request on screen keeps its object while the person looks at it (only its decided state ends it).
        items = list
        source = pairing
        update()
    }

    /// May an answer read from `asked` in `round` show? Only while that server is still current and no reset ran since.
    nonisolated static func fits(asked: Pairing, round: Int, current: Pairing?, now: Int) -> Bool {
        round == now && asked == current
    }

    /// The server a request on screen came from, which its decision goes to; nil when the request is gone (a server
    /// switch reset the list), so nothing is opened with Face ID or sent to another server.
    nonisolated static func server(of id: String, items: [String], failed: String?, source: Pairing?) -> Pairing? {
        items.contains(id) || failed == id ? source : nil
    }

    func server(of id: String) -> Pairing? {
        Self.server(of: id, items: items.map(\.id), failed: result?.failed?.id, source: source)
    }

    /// For a reader that polls too (ApprovalsCard): reads again only when the copy here is older than `age` seconds.
    func refresh(olderThan age: TimeInterval) async {
        if let at = loadedAt, Date().timeIntervalSince(at) < age { return }
        await refresh()
    }

    /// Brings one request to the front of the popup (a task's approval card), also one put off with Later.
    func show(_ id: String) async {
        later.remove(id)
        if !items.contains(where: { $0.id == id }) { await refresh() }
        if let n = items.firstIndex(where: { $0.id == id }) { items.insert(items.remove(at: n), at: 0) }
        update()
    }

    func putOff(_ id: String) {
        later.insert(id)
        update()
    }

    func finished(_ id: String, _ note: ApproveActions.Note?, denied: Bool = false, failed: PendingApproval? = nil) {
        items.removeAll { $0.id == id }
        if let note { showResult(id, note, denied: denied, failed: failed) }
        update()
        Task { await refresh() }
    }

    /// Shows the outcome. A failure with Try again waits for the person (Try again, Later or a tap outside); it never
    /// turns into a request whose only way out is Deny. Every other outcome closes by itself.
    private func showResult(_ id: String, _ note: ApproveActions.Note, denied: Bool = false, failed: PendingApproval? = nil) {
        result = (id, note, denied, failed)
        update()
        guard failed == nil else { return }
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(note.ok ? 1.4 : 3.5))
            guard let self, self.result?.id == id, self.result?.failed == nil else { return }
            self.result = nil
            self.update()
        }
    }

    /// Closes the outcome now: Later, a tap outside or a swipe down (a request that is still open on Taskdesk, an SMS
    /// code or the Mac, waits under Later; a login or an account request ended with the failure, and the agent was
    /// told it may ask again).
    func dismissResult() {
        guard let r = result else { return }
        if let a = r.failed { later.insert(a.id) }
        result = nil
        update()
    }

    /// Try again after a failure. A login, card, change or account request ended with the failure, so Taskdesk opens
    /// the same request once more and the popup shows it; an SMS code or a Mac request is still open and shows again.
    func tryAgain() async {
        guard let r = result, let a = r.failed else { return }
        switch a {
        case .login, .connector:
            guard let pairing = server(of: a.id) else { return }
            switch await ApproveActions.retry(api: API(pairing: pairing), path: a.path) {
            case .success(let id):
                result = nil
                await refresh(force: true)
                await show(a.isConnector ? "c:\(id)" : "l:\(id)")
            case .failure(let e):
                // Closes by itself like every outcome without Try again (it used to stay with no way out).
                showResult(r.id, (false, e.localizedDescription))
            }
        case .sms, .mac:
            later.remove(a.id)
            result = nil
            await refresh(force: true)
            await show(a.id)
        }
    }

    /// The popup lives in a window of its own above the app, so it shows over any sheet or full-screen view.
    private func update() {
        let want = !shown.isEmpty || result != nil
        if want, window == nil {
            guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState == .foregroundActive })
                ?? UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
                // Right at launch the scene is not connected yet: try again in a moment.
                Task { @MainActor [weak self] in
                    try? await Task.sleep(for: .milliseconds(300))
                    self?.update()
                }
                return
            }
            let w = PassThroughWindow(windowScene: scene)
            w.windowLevel = .alert + 1
            w.backgroundColor = .clear
            let host = UIHostingController(rootView: ApprovalPrompt(center: self))
            host.view.backgroundColor = .clear
            w.rootViewController = host
            w.makeKeyAndVisible()
            window = w
        } else if !want, let w = window {
            window = nil
            w.isHidden = true
            // The app's own window takes the keyboard again.
            w.windowScene?.windows.first { $0 !== w && !$0.isHidden }?.makeKey()
        }
    }
}

#if DEBUG
extension ApprovalCenter {
    static func demo(_ kind: String) -> [PendingApproval] {
        func decode<T: Decodable>(_ json: String) -> T { try! JSONDecoder().decode(T.self, from: Data(json.utf8)) }
        let now = Date().timeIntervalSince1970 * 1000
        let logins: WebLoginsPage = decode(#"{"person":"demo","minutes":120,"vaults":[{"slug":"private","name":"Private","tier":"request","manager":"onepassword"}],"grants":[]}"#)
        switch kind {
        case "card":
            let g: LoginGrantItem = decode(#"{"id":"d1","taskTitle":"Book the train to Munich","reason":"Pay the ICE ticket Berlin to Munich on 12 Dec, seat 42","sites":["bahn.de"],"items":[{"vault":"private","id":"x","title":"Visa •••• 4242","host":"bahn.de"}],"vaults":["private"],"vaultNames":{"private":"Private"},"minutes":10,"state":"pending","fills":[],"kind":"card","amount":"€89.90","submit":false}"#)
            return [.login(g, logins)]
        case "store-card": // the App Store screenshots (SHOTS_ONLY=store): the same payment as Android's demo
            let g: LoginGrantItem = decode(#"{"id":"d6","taskTitle":"Renew the domain","reason":"Renew the company domain for one year","sites":["registrar.example"],"items":[{"vault":"private","id":"x","title":"Company Visa •••• 4242","host":"registrar.example"}],"vaults":["private"],"vaultNames":{"private":"Private"},"minutes":10,"state":"pending","fills":[],"kind":"card","amount":"$12.00","submit":true}"#)
            return [.login(g, logins)]
        case "mac":
            let g: MacGrantItem = decode(#"{"id":"d2","taskId":"t","taskTitle":"Build the iOS app","mac":"m","scopes":["shell"],"minutes":120,"reason":"xcodebuild -scheme Taskdesk test","state":"pending"}"#)
            return [.mac(g)]
        case "sms":
            let r: SMSRequest = decode("{\"id\":\"d3\",\"taskId\":\"t\",\"taskTitle\":\"Download the tax certificate\",\"reason\":\"Sign in to the bank to download the 2026 tax certificate\",\"site\":\"bank.example\",\"host\":\"bank.example\",\"from\":\"Bank\",\"state\":\"pending\",\"createdAt\":\(now),\"until\":\(now + 300000)}")
            return [.sms(r)]
        case "connector":
            let page: VaultPage = decode(#"{"providers":[],"accounts":[{"id":"a","provider":"google","email":"demo@example.com","connector":"google-private"}],"grants":[{"id":"d4","taskId":"t","taskTitle":"Find the flight booking","account":"a","reason":"Search the mail for the Lufthansa booking of next week","minutes":30,"mode":"read","state":"pending","calls":[]}]}"#)
            return [.connector(page.grants[0], page)]
        default:
            let g: LoginGrantItem = decode(#"{"id":"d5","taskTitle":"Check the electricity bill","reason":"Sign in to download the November invoice","sites":["energy.example"],"items":[{"vault":"private","id":"y","title":"Energy","host":"energy.example"}],"vaults":["private"],"vaultNames":{"private":"Private"},"minutes":120,"state":"pending","fills":[]}"#)
            return [.login(g, logins), .sms(decode("{\"id\":\"d6\",\"taskId\":\"t\",\"taskTitle\":\"x\",\"reason\":\"x\",\"site\":\"x\",\"host\":\"x\",\"state\":\"pending\",\"createdAt\":\(now),\"until\":\(now)}"))]
        }
    }
}
#endif

private final class PassThroughWindow: UIWindow {}

/// One waiting request of any kind.
enum PendingApproval: Identifiable {
    case connector(VaultGrant, VaultPage)
    case login(LoginGrantItem, WebLoginsPage)
    case sms(SMSRequest)
    case mac(MacGrantItem)

    var id: String {
        switch self {
        case .connector(let g, _): return "c:\(g.id)"
        case .login(let g, _): return "l:\(g.id)"
        case .sms(let r): return "s:\(r.id)"
        case .mac(let g): return "m:\(g.id)"
        }
    }

    /// The deny call of this request.
    var path: String {
        switch self {
        case .connector(let g, _): return "/api/vault/grants/\(g.id)"
        case .login(let g, _): return "/api/vault/logins/\(g.id)"
        case .sms(let r): return "/api/vault/sms/\(r.id)"
        case .mac(let g): return "/api/vault/mac/\(g.id)"
        }
    }
}

/// What the popup shows of a request: all of it from the request itself (for a login: from the signed text, the same
/// text Face ID signs). The site (or account, or computer) comes first and biggest, since that is what the person
/// checks; who asks and why stay small, and how long and from where as chips. No explanations the person has read
/// before (who types the login, what the agent sees, which token opens).
struct ApprovalFace {
    var symbol: String
    /// The kind of request, the small word top left (Login, Payment, …).
    var kind: String
    /// The site, account or computer: the biggest line.
    var headline: String
    /// A payment's amount, shown above the site.
    var big: String?
    /// A command on the computer, in a mono box under the headline.
    var command: String?
    /// The task that asks.
    var task: String
    var reason: String
    /// Extra lines under the headline (a change's old → new, logins that do not just repeat the site).
    var lines: [String] = []
    /// Short facts as chips: how long, read or write, which card; `danger` tints the first one.
    var chips: [String] = []
    /// Where a login comes from: vault and password manager.
    var source: String?
    var danger = false
    var cannot: String?

    @MainActor
    static func of(_ a: PendingApproval) -> ApprovalFace {
        switch a {
        case .connector(let g, let page):
            let write = g.mode == "write"
            return ApprovalFace(symbol: "lock.shield.fill", kind: tr("Account"), headline: page.name(g.account), task: g.taskTitle, reason: g.reason,
                                chips: [write ? tr("Read and write") : tr("Read only"), "\(g.minutes) min"], danger: write)
        case .mac(let g):
            let window = MacGuardKey.window
            return ApprovalFace(symbol: "laptopcomputer", kind: tr("Your computer"), headline: tr("Run on your computer"), command: g.reason, task: g.taskTitle, reason: "",
                                chips: [window == 0 ? tr("This step only") : tr("All tasks, {time}", ["time": MacGuardKey.windowText(window)]), g.scopeText], danger: true)
        case .sms(let r):
            return ApprovalFace(symbol: "message.fill", kind: tr("SMS code"), headline: r.site, task: r.taskTitle, reason: r.reason,
                                chips: r.from.map { [tr("SMS from {sender}", ["sender": $0])] } ?? [])
        case .login(let g, let page):
            var f: ApprovalFace
            if let s = g.shown {
                let sites = (s.sites ?? []).joined(separator: ", ")
                let from = ApprovalFace.source(Set((s.items ?? []).map(\.vault)).sorted().map { (s.vaultName($0), page.manager(of: $0)) })
                if s.kind == "logins-change" {
                    let lines = ShownChange.lines(s) ?? []
                    f = ApprovalFace(symbol: "square.and.pencil", kind: tr("Change in 1Password"), headline: lines.first ?? tr("Change"), task: s.task, reason: s.reason,
                                     lines: Array(lines.dropFirst()))
                } else if let c = s.card {
                    f = ApprovalFace(symbol: "creditcard.fill", kind: tr("Payment"), headline: sites, big: c.amount.isEmpty ? nil : c.amount, task: s.task, reason: s.reason,
                                     chips: [c.submit ? tr("One payment, Taskdesk presses pay") : tr("One payment"), s.items?.first.map(itemLabel) ?? tr("Card")],
                                     source: from, danger: true)
                } else {
                    f = ApprovalFace(symbol: "key.fill", kind: tr("Login"), headline: sites, task: s.task, reason: s.reason,
                                     lines: (s.items ?? []).filter { !ApprovalFace.repeatsSite($0.title, hosts: (s.sites ?? []) + [$0.host]) }.map(itemLabel),
                                     chips: [tr("{n} h", ["n": (s.minutes ?? 120) / 60])], source: from)
                }
            } else {
                let card = g.kind == "card"
                let from = ApprovalFace.source(g.vaults.map { (g.vaultNames?[$0] ?? $0, page.manager(of: $0)) })
                f = ApprovalFace(symbol: card ? "creditcard.fill" : g.kind == "change" ? "square.and.pencil" : "key.fill",
                                 kind: card ? tr("Payment") : g.kind == "change" ? tr("Change in 1Password") : tr("Login"),
                                 headline: g.sites.joined(separator: ", "), big: card ? g.amount : nil, task: g.taskTitle, reason: g.reason,
                                 lines: g.items.filter { $0.id != nil && !ApprovalFace.repeatsSite($0.title, hosts: g.sites + [$0.host]) }.map(\.title),
                                 chips: [card ? tr("One payment") : tr("{n} h", ["n": g.minutes / 60])], source: from, danger: card)
            }
            if ApproveActions.loginCannotShow(g) { f.cannot = tr("This change cannot be shown as it would be signed. Update Taskdesk on the server, then look again.") }
            return f
        }
    }

    /// Does a login's title only repeat its site ("Salesforce" for salesforce.com)? Then the popup leaves it out.
    nonisolated static func repeatsSite(_ title: String, hosts: [String]) -> Bool {
        let t = title.lowercased().filter { $0.isLetter || $0.isNumber }
        guard !t.isEmpty else { return true }
        return hosts.contains { h in
            let host = h.lowercased().hasPrefix("www.") ? String(h.lowercased().dropFirst(4)) : h.lowercased()
            let whole = host.filter { $0.isLetter || $0.isNumber }
            let name = (host.split(separator: ".").dropLast().last.map(String.init) ?? host).filter { $0.isLetter || $0.isNumber }
            return t == whole || t == name
        }
    }

    /// "Work · 1Password": each vault once, with its password manager when known.
    nonisolated static func source(_ vaults: [(String, String?)]) -> String? {
        var seen = Set<String>()
        let parts = vaults.compactMap { v -> String? in
            let line = [v.0, managerName(v.1)].compactMap { $0 }.joined(separator: " · ")
            return seen.insert(line).inserted ? line : nil
        }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }

    nonisolated static func managerName(_ m: String?) -> String? {
        switch m {
        case "onepassword": return "1Password"
        case "bitwarden": return "Bitwarden"
        case "keepassxc": return "KeePassXC"
        case "taskdesk": return "Taskdesk"
        default: return nil
        }
    }
}

extension WebLoginsPage {
    /// The password manager of a vault, from the vault list (nil when the list does not name it).
    func manager(of slug: String) -> String? { vaults.first { $0.slug == slug }?.manager }
}

struct ApprovalPrompt: View {
    @ObservedObject var center: ApprovalCenter
    @State private var busy = false
    @State private var code = ""
    @State private var auto: (code: String, sender: String?)?
    @State private var appeared = false
    @FocusState private var codeFocus: Bool
    @State private var drag: CGFloat = 0

    /// Tap outside or swipe down: always closes, also while a call is under way (an approval that finishes after it
    /// still shows its outcome, which closes the same way).
    private func close() {
        if center.result != nil { center.dismissResult() }
        else if let a = center.shown.first { center.putOff(a.id) }
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            // A tap outside the card closes it: an outcome at once, a request goes to Later (like its Later button).
            Color.black.opacity(appeared ? 0.45 : 0).ignoresSafeArea()
                .contentShape(Rectangle())
                .onTapGesture { close() }
                .accessibilityAddTraits(.isButton)
                .accessibilityLabel(tr("Close"))
            if appeared {
                card
                    .offset(y: drag)
                    .simultaneousGesture(
                        DragGesture()
                            .onChanged { v in drag = max(0, v.translation.height) }
                            .onEnded { v in
                                // A swipe down closes it the same way; a short pull springs back.
                                if v.translation.height > 80 || v.predictedEndTranslation.height > 200 { close() }
                                withAnimation(.spring(duration: 0.3)) { drag = 0 }
                            }
                    )
                    .transition(.move(edge: .bottom))
            }
        }
        .animation(.spring(duration: 0.35), value: appeared)
        .onAppear { appeared = true }
    }

    @ViewBuilder private var card: some View {
        VStack(spacing: 0) {
            Capsule().fill(Palette.line).frame(width: 36, height: 5).padding(.top, 8)
            if let r = center.result {
                resultView(r.note, denied: r.denied, failed: r.failed)
            } else if let a = center.shown.first {
                request(a, of: center.shown.count)
                    .id(a.id)
                    .onAppear { prefill(a) }
            }
        }
        .frame(maxWidth: 520)
        // The surface runs to the screen's bottom edge; the content stays above the home indicator and the keyboard.
        .background {
            UnevenRoundedRectangle(topLeadingRadius: 28, topTrailingRadius: 28, style: .continuous)
                .fill(Palette.surface).ignoresSafeArea(.container, edges: .bottom)
        }
    }

    private func resultView(_ n: ApproveActions.Note, denied: Bool, failed: PendingApproval?) -> some View {
        VStack(spacing: 14) {
            Image(systemName: !n.ok ? "xmark.octagon.fill" : denied ? "hand.raised.fill" : "checkmark.circle.fill")
                .font(.system(size: 64)).foregroundStyle(!n.ok ? Palette.danger : denied ? Palette.inkMuted : Palette.live)
                .symbolEffect(.bounce, value: n.text)
            Text(failed != nil ? tr("Approval failed") : !n.ok ? tr("Not done") : denied ? tr("Denied") : tr("Approved")).font(.title2.weight(.bold))
            Text(n.text).font(.callout).foregroundStyle(Palette.inkMuted).multilineTextAlignment(.center)
            if let a = failed {
                // Not a denial: the agent is told what failed and may ask again.
                Text(a.endsOnFailure ? tr("Nothing was denied. The agent is told why and may ask again.") : tr("The request is still open."))
                    .font(.footnote).foregroundStyle(Palette.inkFaint).multilineTextAlignment(.center)
                VStack(spacing: 10) {
                    if canRetry(a) {
                        Button { Task { busy = true; await center.tryAgain(); busy = false } } label: {
                            HStack {
                                if busy { ProgressView().tint(Palette.onInk) } else { Image(systemName: "arrow.clockwise") }
                                Text(tr("Try again"))
                            }
                            .font(.headline).frame(maxWidth: .infinity, minHeight: 52)
                            .foregroundStyle(Palette.onInk)
                            .background(Palette.ink, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        }
                        .disabled(busy)
                    }
                    Button { center.dismissResult() } label: {
                        Text(tr("Later")).font(.headline).frame(maxWidth: .infinity, minHeight: 48)
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Palette.line, lineWidth: 1))
                    }
                    .disabled(busy)
                }
                .padding(.top, 8)
            }
        }
        .padding(.horizontal, 24).padding(.top, 36).padding(.bottom, failed != nil ? 16 : 36)
        .frame(maxWidth: .infinity)
    }

    /// Try again helps unless Taskdesk said it cannot (a rate limit until a time, a sign-in to redo).
    private func canRetry(_ a: PendingApproval) -> Bool {
        a.endsOnFailure ? ApproveActions.retryable.contains(a.path) : true
    }

    private func request(_ a: PendingApproval, of count: Int) -> some View {
        let f = ApprovalFace.of(a)
        return VStack(spacing: 0) {
            HStack {
                Label(f.kind, systemImage: f.symbol).font(.footnote.weight(.semibold)).foregroundStyle(f.danger ? Palette.danger : Palette.inkMuted)
                Spacer()
                if count > 1 { Text(tr("1 of {n}", ["n": count])).font(.footnote.monospacedDigit()).foregroundStyle(Palette.inkFaint) }
                Button(tr("Later")) { center.putOff(a.id) }.font(.footnote.weight(.semibold)).padding(.leading, 10).disabled(busy)
            }
            .padding(.horizontal, 20).padding(.top, 10)

            // The site first and biggest (what the person checks), then who asks, why, and the facts as chips.
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let big = f.big, !big.isEmpty {
                        Text(big).font(.system(size: 40, weight: .bold).monospacedDigit()).padding(.top, 12)
                    }
                    Text(f.headline).font(.system(size: f.big == nil ? 28 : 22, weight: .bold)).lineLimit(3)
                        .padding(.top, f.big == nil ? 14 : 2)
                    ForEach(Array(f.lines.enumerated()), id: \.offset) { _, l in
                        Text(l).font(.subheadline).foregroundStyle(Palette.inkMuted).padding(.top, 2)
                    }
                    if let c = f.command {
                        Text(c).font(.system(.subheadline, design: .monospaced)).lineLimit(6)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(10)
                            .background(Palette.bubble, in: RoundedRectangle(cornerRadius: 10, style: .continuous)).padding(.top, 8)
                    }
                    Text(f.task).font(.body).foregroundStyle(Palette.inkMuted).padding(.top, 6)
                    if !f.reason.isEmpty {
                        Text(f.reason).font(.subheadline).foregroundStyle(Palette.inkFaint).padding(.top, 8)
                    }
                    if !f.chips.isEmpty || f.source != nil {
                        WrapChips(chips: f.chips.filter { !$0.isEmpty }, source: f.source, danger: f.danger).padding(.top, 14)
                    }
                    if let c = f.cannot { Text(c).font(.footnote).foregroundStyle(Palette.danger).padding(.top, 10) }
                    if case .sms = a { smsField.padding(.top, 14) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20)
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(maxHeight: 460)

            VStack(spacing: 10) {
                Button { Task { await approve(a) } } label: {
                    HStack {
                        if busy { ProgressView().tint(Palette.onInk) } else { Image(systemName: Biometry.name == "Touch ID" ? "touchid" : "faceid") }
                        Text(approveLabel(a))
                    }
                    .font(.headline).frame(maxWidth: .infinity, minHeight: 52)
                    .foregroundStyle(Palette.onInk)
                    .background(Palette.ink, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .disabled(busy || f.cannot != nil || (a.isSMS && SMSCode.clean(code).count < 3))
                .opacity(busy || f.cannot != nil || (a.isSMS && SMSCode.clean(code).count < 3) ? 0.5 : 1)
                Button(role: .destructive) { Task { await deny(a) } } label: {
                    Text(tr("Deny")).font(.headline).frame(maxWidth: .infinity, minHeight: 48)
                        .foregroundStyle(Palette.danger)
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Palette.danger.opacity(0.5), lineWidth: 1))
                }
                .disabled(busy)
            }
            .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 12)
        }
    }

    private var smsField: some View {
        VStack(spacing: 6) {
            TextField(tr("Code from the SMS"), text: Binding(get: { code }, set: { code = $0; auto = nil }))
                .textContentType(.oneTimeCode).keyboardType(.numberPad)
                .font(.title2.monospacedDigit().weight(.semibold)).multilineTextAlignment(.center)
                .focused($codeFocus)
                .padding(12).background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            if let s = auto?.sender { Label(tr("From the SMS of {sender}", ["sender": s]), systemImage: "message").font(.caption).foregroundStyle(Palette.inkMuted) }
        }
    }

    private func approveLabel(_ a: PendingApproval) -> String {
        if case .sms = a { return tr("Send with {biometry}", ["biometry": Biometry.name]) }
        return tr("Approve with {biometry}", ["biometry": Biometry.name])
    }

    /// An SMS request: the newest code the Shortcuts automation kept; else the field gets the keyboard (iOS suggests it).
    private func prefill(_ a: PendingApproval) {
        code = ""
        auto = nil
        guard case .sms(let r) = a else { return }
        if let k = SMSInbox.newest(after: Date(timeIntervalSince1970: r.createdAt / 1000)) {
            code = k.code
            auto = (k.code, k.sender)
        } else {
            codeFocus = true
        }
    }

    private func approve(_ a: PendingApproval) async {
        guard let pairing = center.server(of: a.id) else { return }
        let api = API(pairing: pairing)
        busy = true
        defer { busy = false }
        let note: ApproveActions.Note?
        switch a {
        case .connector(let g, let page): note = await ApproveActions.connector(api: api, g, page)
        case .login(let g, let page): note = await ApproveActions.login(api: api, g, page)
        case .sms(let r): note = await ApproveActions.sms(api: api, r, code: SMSCode.clean(code), typed: auto?.code != SMSCode.clean(code), sender: auto?.sender)
        case .mac(let g): note = await ApproveActions.mac(api: api, g)
        }
        // Face ID cancelled: the request stays, nothing happened.
        guard let note else { return }
        Haptics.decided(ok: note.ok)
        center.finished(a.id, note, failed: note.ok ? nil : a)
    }

    private func deny(_ a: PendingApproval) async {
        guard let pairing = center.server(of: a.id) else { return }
        busy = true
        defer { busy = false }
        let failed = await ApproveActions.deny(api: API(pairing: pairing), path: a.path)
        center.finished(a.id, failed ?? (true, tr("The agent is told.")), denied: failed == nil)
    }
}

/// The popup's facts as small chips in a row that wraps: the first one tinted for a payment, a command or writing,
/// the source (vault · password manager) last and quiet.
private struct WrapChips: View {
    var chips: [String]
    var source: String?
    var danger: Bool

    var body: some View {
        FlowRow(spacing: 6) {
            ForEach(Array(chips.enumerated()), id: \.offset) { n, c in
                Text(c).font(.footnote.weight(.medium)).padding(.horizontal, 8).padding(.vertical, 4)
                    .foregroundStyle(danger && n == 0 ? Palette.danger : Palette.inkMuted)
                    .background(danger && n == 0 ? Palette.dangerSoft : Palette.bubble, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            }
            if let s = source {
                Label(s, systemImage: "lock.fill").font(.footnote).foregroundStyle(Palette.inkFaint).padding(.vertical, 4)
            }
        }
    }
}

/// Lays its children out left to right and wraps to a new line when the width runs out.
private struct FlowRow: Layout {
    var spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if x > 0, x + s.width > width { y += line + spacing; x = 0; line = 0 }
            x += s.width + spacing
            line = max(line, s.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: min(widest, width), height: y + line)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, line: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(ProposedViewSize(width: bounds.width, height: nil))
            if x > bounds.minX, x + s.width > bounds.maxX { y += line + spacing; x = bounds.minX; line = 0 }
            v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: min(s.width, bounds.width), height: s.height))
            x += s.width + spacing
            line = max(line, s.height)
        }
    }
}

extension PendingApproval {
    var isSMS: Bool { if case .sms = self { return true } else { return false } }
    var isConnector: Bool { if case .connector = self { return true } else { return false } }
    /// A failed approval ends a login, card, change or account request on Taskdesk (ApproveActions.failed); an SMS
    /// code or a Mac request stays open.
    var endsOnFailure: Bool {
        switch self {
        case .login, .connector: return true
        case .sms, .mac: return false
        }
    }
    var isMac: Bool { if case .mac = self { return true } else { return false } }
}
