import XCTest
@testable import Dreamshift

/// Provider vendor grouping, per-group limits and reset times on iOS (mirrors web/vendors.test.ts).
final class ProviderUsageTests: XCTestCase {
    private func provider(_ id: String, kind: String, ready: Bool = true, usage: [ProviderUsage.UsageWindow]? = nil, limitedUntil: Double? = nil) -> ProviderUsage {
        ProviderUsage(id: id, kind: kind, name: id, ready: ready, status: "ok", usage: usage, limitedUntil: limitedUntil)
    }

    func testByVendorSkipsClaudeAndEmptySections() {
        let sections = ProviderUsage.byVendor([
            provider("claude", kind: "claude"),
            provider("openrouter", kind: "openrouter"),
            provider("antigravity", kind: "antigravity"),
            provider("ollama", kind: "ollama"),
        ])
        XCTAssertEqual(sections.map(\.label), ["Google", "Open source"])
        XCTAssertEqual(sections[0].providers.map(\.id), ["antigravity"])
        XCTAssertEqual(sections[1].providers.map(\.id), ["openrouter", "ollama"])
        XCTAssertTrue(ProviderUsage.byVendor([provider("claude", kind: "claude")]).isEmpty)
    }

    /// web/vendors.test.ts `vendorOrder`: Claude first, ready or not; then ready sections, then the rest; in each part
    /// Claude, OpenAI, Google, xAI first, the others by name.
    func testVendorOrderReadyFirstThenVendorPriority() {
        let sections: [(label: String, ready: Bool)] = [
            ("Claude", false), ("Amazon", true), ("xAI", true), ("Google", true), ("OpenAI", true), ("Open source", false),
        ]
        let ordered = ProviderUsage.vendorOrder(sections, label: { $0.label }, ready: { $0.ready })
        XCTAssertEqual(ordered.map { $0.label }, ["Claude", "OpenAI", "Google", "xAI", "Amazon", "Open source"])
        let allReady = ProviderUsage.vendorOrder([("OpenAI", true), ("Claude", true)], label: { $0.0 }, ready: { $0.1 })
        XCTAssertEqual(allReady.map { $0.0 }, ["Claude", "OpenAI"])
    }

    func testMultiGroupAntigravityLimitsSubgroupOnly() {
        let now: Double = 1_000_000
        let agy = provider("antigravity", kind: "antigravity", usage: [
            .init(group: "Gemini", window: "5h", pct: 34, resetsAt: now + 7_200_000),
            .init(group: "Gemini", window: "week", pct: 33, resetsAt: now + 400_000_000),
            .init(group: "Claude and GPT", window: "5h", pct: 100, resetsAt: now + 3_600_000),
            .init(group: "Claude and GPT", window: "week", pct: 50, resetsAt: now + 500_000_000),
        ])
        let groups = agy.groups(now: now)
        XCTAssertEqual(groups.map(\.name), ["Gemini", "Claude and GPT"])
        XCTAssertFalse(groups[0].limited)
        XCTAssertNil(groups[0].limitedUntil)
        XCTAssertTrue(groups[1].limited)
        XCTAssertEqual(groups[1].limitedUntil, now + 3_600_000)
        XCTAssertEqual(groups[0].windows.map(\.label), ["5 hours", "Week"])
        XCTAssertNil(agy.limit(now: now))
    }

    func testAllGroupsFullOrSingleGroupOrRuntimeLimit() {
        let now: Double = 1_000_000
        let bothFull = provider("antigravity", kind: "antigravity", usage: [
            .init(group: "Gemini", window: "5h", pct: 100, resetsAt: now + 3_600_000),
            .init(group: "Gemini", window: "week", pct: 100, resetsAt: now + 90_000_000),
            .init(group: "Claude and GPT", window: "5h", pct: 100, resetsAt: now + 7_200_000),
        ])
        XCTAssertEqual(bothFull.groups(now: now)[0].limitedUntil, now + 90_000_000)
        XCTAssertEqual(bothFull.limit(now: now), .init(resetsAt: now + 7_200_000))

        let codex = provider("codex", kind: "codex", usage: [
            .init(group: "Codex", window: "5h", pct: 100, resetsAt: now + 5_400_000),
            .init(group: "Codex", window: "week", pct: 40, resetsAt: now + 300_000_000),
        ])
        XCTAssertEqual(codex.limit(now: now), .init(resetsAt: now + 5_400_000))

        let codexSpark = provider("codex", kind: "codex", usage: [
            .init(group: "Codex", window: "week", pct: 100, resetsAt: now + 5_400_000),
            .init(group: "GPT-5.3 Spark", window: "week", pct: 0, resetsAt: now + 5_400_000, oneModel: true),
        ])
        XCTAssertEqual(codexSpark.limit(now: now), .init(resetsAt: now + 5_400_000))

        let runtime = provider("custom", kind: "anthropic", limitedUntil: now + 1_800_000)
        XCTAssertEqual(runtime.limit(now: now), .init(resetsAt: now + 1_800_000))

        let expired = provider("openrouter", kind: "openrouter", usage: [
            .init(group: "OpenRouter", window: "day", pct: 100, resetsAt: now - 1),
        ], limitedUntil: now - 1)
        XCTAssertFalse(expired.groups(now: now)[0].limited)
        XCTAssertNil(expired.limit(now: now))
    }

    func testDecodesApiProvidersPayload() throws {
        let json = """
        {"providers":[
          {"id":"claude","kind":"claude","name":"Claude","ready":true,"status":"Claude account"},
          {"id":"openrouter","kind":"openrouter","name":"OpenRouter","ready":true,"status":"Key works · $42.13 left","usage":[{"group":"OpenRouter","window":"week","pct":16,"resetsAt":1796601600000}]},
          {"id":"antigravity","kind":"antigravity","name":"Google Antigravity","ready":true,"status":"Signed in · 20 models","usage":[{"group":"Gemini","window":"5h","pct":51,"resetsAt":1796485854000}],"limitedUntil":null}
        ]}
        """
        struct Resp: Codable { var providers: [ProviderUsage] }
        let decoded = try JSONDecoder().decode(Resp.self, from: Data(json.utf8))
        let sections = ProviderUsage.byVendor(decoded.providers)
        XCTAssertEqual(sections.map(\.label), ["Google", "Open source"])
        XCTAssertEqual(sections[1].providers[0].groups(now: 0)[0].windows[0].label, "Week")
    }

    func testLimitRowCases() throws {
        struct ProviderCase: Decodable { var id: String; var kind: String; var name: String; var accountIds: [String]? }
        struct TaskCase: Decodable {
            var provider: String?; var incognito: Bool?; var limitLogin: Bool?; var limitNoModel: Bool?
            var limitSignedOut: Bool?; var limitFailed: String?; var limitRemoved: String?
        }
        struct RowCase: Decodable { var name: String; var task: TaskCase; var providers: [ProviderCase]?; var creditOnly: Bool?; var row: String; var lede: String }
        struct File: Decodable { var providers: [ProviderCase]; var cases: [RowCase] }
        let url = try XCTUnwrap(Bundle(for: ProviderUsageTests.self).url(forResource: "limitrow.cases", withExtension: "json"))
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        let toUsage: ([ProviderCase]) -> [ProviderUsage] = { list in
            list.map { ProviderUsage(id: $0.id, kind: $0.kind, name: $0.name, ready: false, status: "", accountIds: $0.accountIds) }
        }
        for c in file.cases {
            var t = TaskItem(id: "t", title: "T", cwd: "/", status: "input", busy: false, pending: "limit", updatedAt: 1)
            t.provider = c.task.provider; t.incognito = c.task.incognito; t.limitLogin = c.task.limitLogin
            t.limitNoModel = c.task.limitNoModel; t.limitSignedOut = c.task.limitSignedOut
            t.limitFailed = c.task.limitFailed; t.limitRemoved = c.task.limitRemoved
            let ps = toUsage(c.providers ?? file.providers)
            XCTAssertEqual(ProviderUsage.limitRowText(t, creditOnly: c.creditOnly == true, providers: ps), c.row, "\(c.name): row")
            XCTAssertEqual(ProviderUsage.accountSwitchLede(login: t.limitLogin == true, task: t, providers: ps), c.lede, "\(c.name): lede")
        }
    }
}
