import SwiftUI

/// Settings › Agent browser on a server, as the web's (web/AgentBrowser.tsx): the Chrome on the server that agents use
/// for websites. Its live view (the phone's own `LiveBrowserView`), the network exit each site goes through (GET/POST
/// /api/browser/routes, server/browsernet.ts; an admin changes it) and the sites whose sign-ins are wiped after each task
/// (GET/POST /api/browser/sensitive, server/sensitive.ts; only who may edit that list changes it). A single computer has
/// no server browser (its agents use the computer's own Chrome profile, set up there), so the row shows on a server only.

struct BrowserRoutes: Decodable, Equatable {
    var defaultExit: String
    var exits: [String]
    var sites: [String: String]
}
struct SensitiveSites: Decodable, Equatable {
    var sites: [String]
    var canEditSites: Bool
}

extension API {
    func browserRoutes() async throws -> BrowserRoutes { try JSONDecoder().decode(BrowserRoutes.self, from: await send("/api/browser/routes", timeout: 20)) }
    /// `exit` "default" puts the site back on the default exit.
    func browserRoute(_ site: String, _ exit: String) async throws -> BrowserRoutes {
        try JSONDecoder().decode(BrowserRoutes.self, from: await send("/api/browser/routes", method: "POST", body: ["site": site, "exit": exit], timeout: 20))
    }
    func sensitiveSites() async throws -> SensitiveSites { try JSONDecoder().decode(SensitiveSites.self, from: await send("/api/browser/sensitive", timeout: 20)) }
    func setSensitiveSites(_ sites: [String]) async throws -> SensitiveSites {
        try JSONDecoder().decode(SensitiveSites.self, from: await send("/api/browser/sensitive", method: "POST", body: ["sites": sites], timeout: 20))
    }
}

enum BrowserSites {
    /// A site as people type it: a host name without scheme, path or "www." (web siteOf). Empty when it is none.
    static func site(_ text: String) -> String {
        var h = text.trimmingCharacters(in: .whitespaces).lowercased()
        h = h.replacingOccurrences(of: "^[a-z]+://", with: "", options: .regularExpression)
        h = h.replacingOccurrences(of: "[/?#].*$", with: "", options: .regularExpression)
        h = h.replacingOccurrences(of: ":\\d+$", with: "", options: .regularExpression)
        h = h.replacingOccurrences(of: "^www\\.", with: "", options: .regularExpression)
        return h.range(of: "^[a-z0-9-]+(\\.[a-z0-9-]+)+$", options: .regularExpression) != nil ? h : ""
    }
}

struct AgentBrowserView: View {
    @EnvironmentObject var store: Store
    @State private var routes: BrowserRoutes?
    @State private var sensitive: SensitiveSites?
    @State private var error: String?
    @State private var newSite = ""
    @State private var newExit = "careful" // i18n-ignore: id
    @State private var newSensitive = ""
    @State private var busy = ""
    @State private var live = false
    private typealias B = SettingsTree.Browser

    private var admin: Bool { !store.multiplayer || store.me?.admin == true }

    var body: some View {
        Form {
            Section {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tr(B.liveView))
                        Text(tr("Watch the agents, sign in to a site yourself, paste a key")).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button(tr("Open")) { live = true }.buttonStyle(.borderedProminent).tint(Palette.live).controlSize(.small)
                }
            } footer: {
                Text(tr("The Chrome on this server that agents use for websites. Sign-ins made there stay for later tasks."))
            }
            if let error {
                Section {
                    Text(error).foregroundStyle(.red)
                    Button(tr("Try again")) { Task { await load() } }
                }
            }
            Section {
                LabeledContent(tr(B.otherSites)) {
                    Text(routes.map { $0.defaultExit.hasPrefix("direct") ? tr("The server's own internet address") : tr("The server's default proxy") } ?? tr("Loading…")).foregroundStyle(.secondary).multilineTextAlignment(.trailing)
                }
                if let routes {
                    ForEach(routes.sites.sorted { $0.key < $1.key }, id: \.key) { site, exit in
                        if admin {
                            HStack {
                                Picker(site, selection: Binding(get: { exit }, set: { x in Task { await route(site, x) } })) {
                                    ForEach(routes.exits.contains(exit) ? routes.exits : routes.exits + [exit], id: \.self) { x in Text(exitName(x)).tag(x) }
                                }
                                .accessibilityLabel(tr("Exit for {site}", ["site": site]))
                                .disabled(busy == site)
                            }
                            .swipeActions { Button(tr("Remove"), role: .destructive) { Task { await route(site, "default") } } } // i18n-ignore: id
                            .contextMenu { Button(tr("Back to the default exit"), systemImage: "arrow.uturn.backward") { Task { await route(site, "default") } } } // i18n-ignore: id
                        } else {
                            LabeledContent(site) { Text(exitName(exit)).foregroundStyle(.secondary) }
                        }
                    }
                    if admin && !routes.exits.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(tr(B.addSite)).font(.subheadline)
                            TextField("example.com", text: $newSite) // i18n-ignore: an example address
                                .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                                .accessibilityLabel(tr("Site address"))
                            if routes.exits.count > 1 {
                                Picker(tr("Exit"), selection: $newExit) {
                                    ForEach(routes.exits, id: \.self) { x in Text(exitName(x)).tag(x) }
                                }
                            }
                            Button(tr("Add")) { Task { await addRoute() } }.disabled(newSite.trimmingCharacters(in: .whitespaces).isEmpty || !busy.isEmpty)
                        }
                    }
                }
            } header: { Text(tr(B.exits)) } footer: {
                Text(tr("A site with a hard bot check (Cloudflare and similar) works better through the careful exit. Agents may move a site there themselves when they hit a check.") + (admin ? "" : " " + tr("Only an admin changes this list.")))
            }
            Section {
                if let sensitive {
                    if sensitive.sites.isEmpty { Text(tr("No sites yet")).foregroundStyle(.secondary) }
                    ForEach(sensitive.sites, id: \.self) { site in
                        HStack {
                            Text(site)
                            Spacer()
                            if sensitive.canEditSites {
                                Button(tr("Remove")) { Task { await saveSensitive(sensitive.sites.filter { $0 != site }) } }
                                    .buttonStyle(.bordered).controlSize(.small).disabled(busy == "sensitive")
                            }
                        }
                    }
                    if sensitive.canEditSites {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(tr(B.addSite)).font(.subheadline)
                            HStack {
                                TextField("dashboard.example.com", text: $newSensitive) // i18n-ignore: an example address
                                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                                    .accessibilityLabel(tr("Site address"))
                                Button(tr("Add")) { Task { await addSensitive() } }.disabled(newSensitive.trimmingCharacters(in: .whitespaces).isEmpty || busy == "sensitive")
                            }
                        }
                    }
                } else {
                    Text(tr("Loading…")).foregroundStyle(.secondary)
                }
            } header: { Text(tr(B.signOut)) } footer: {
                Text(tr("Production dashboards and other sensitive sites: their sign-ins are deleted when a task's turn ends, so no agent stays signed in.") + (sensitive.map { $0.canEditSites ? "" : " " + tr("Only an admin changes this list.") } ?? ""))
            }
        }
        .navigationTitle(tr(SettingsTree.entry("browser").key))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .fullScreenCover(isPresented: $live) { if let api = store.api { LiveBrowserView(api: api, url: nil) } }
    }

    private func exitName(_ x: String) -> String {
        x == "careful" ? tr("Careful: home internet address, paced like a person") : x == "default" ? tr("Default") : x // i18n-ignore: ids
    }

    private func load() async {
        guard let api = store.api else { return }
        error = nil
        do {
            let r = try await api.browserRoutes()
            routes = r
            if !r.exits.contains(newExit) { newExit = r.exits.contains("careful") ? "careful" : r.exits.first ?? "" } // i18n-ignore: id
        } catch {
            self.error = error.localizedDescription
        }
        sensitive = (try? await api.sensitiveSites()) ?? SensitiveSites(sites: [], canEditSites: false)
    }

    @discardableResult private func route(_ site: String, _ exit: String) async -> Bool {
        guard let api = store.api else { return false }
        busy = site
        defer { busy = "" }
        do {
            routes = try await api.browserRoute(site, exit)
            store.show(exit == "default" ? tr("{site} uses the default exit again", ["site": site]) : tr("{site} goes out through {exit}", ["site": site, "exit": exit]), undo: nil, reopen: nil)
            return true
        } catch {
            store.show(error.localizedDescription, undo: nil, reopen: nil, icon: "exclamationmark.triangle")
            return false
        }
    }

    private func addRoute() async {
        let site = BrowserSites.site(newSite)
        guard !site.isEmpty else { store.show(tr("Type a site such as example.com"), undo: nil, reopen: nil, icon: "exclamationmark.triangle"); return }
        if await route(site, newExit) { newSite = "" }
    }

    @discardableResult private func saveSensitive(_ sites: [String]) async -> Bool {
        guard let api = store.api else { return false }
        busy = "sensitive"
        defer { busy = "" }
        do {
            sensitive = try await api.setSensitiveSites(sites)
            return true
        } catch {
            store.show(error.localizedDescription, undo: nil, reopen: nil, icon: "exclamationmark.triangle")
            return false
        }
    }

    private func addSensitive() async {
        let site = BrowserSites.site(newSensitive)
        guard !site.isEmpty, let s = sensitive else { store.show(tr("Type a site such as example.com"), undo: nil, reopen: nil, icon: "exclamationmark.triangle"); return }
        if s.sites.contains(site) { newSensitive = ""; return }
        if await saveSensitive(s.sites + [site]) { newSensitive = "" }
    }
}
