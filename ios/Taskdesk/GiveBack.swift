import Foundation

/// Stop gives queued messages back (#3032, server/giveback.ts): a message no agent read leaves the chat, and the first
/// of its writer's devices with the task open takes the text back into the reply box. The rule of web/giveback.ts,
/// web/giveback.cases.json, run by the web, this app (GiveBackTests) and Android (GiveBack.kt).
enum GiveBack {
    /// Whether this device's person has text waiting on the task (a single-user Taskdesk has no person: "").
    static func asks(_ backFor: [String]?, me: String?) -> Bool {
        backFor?.contains(me ?? "") ?? false
    }

    /// The reply box after texts come back: oldest first, a blank line between, in front of what the box holds.
    static func join(_ texts: [String], draft: String) -> String {
        let text = texts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: "\n\n")
        if text.isEmpty { return draft }
        return draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? text : "\(text)\n\n\(draft)"
    }
}
