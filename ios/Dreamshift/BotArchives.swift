import SwiftUI

/// One set of archived chats an earlier Bot handover left with the former owner (GET /api/bots/archives, server
/// handover.ts archiveTransfers).
struct BotArchiveOffer: Codable, Equatable, Identifiable {
    let token: String
    let bot: String
    let name: String
    let other: String
    let count: Int
    /// available (mine to offer), sent (offered, not taken yet) or incoming (offered to me)
    let state: String
    var id: String { bot }

    /// The calls its buttons make, the main one first (web Bots.tsx ArchiveTransfers).
    var actions: [String] {
        switch state {
        case "available": return ["offer"]
        case "sent": return ["cancel"]
        case "incoming": return ["accept", "decline"]
        default: return []
        }
    }

    func label(_ action: String) -> String {
        switch action {
        case "offer": return tr("Offer")
        case "cancel": return tr("Take the offer back")
        case "accept": return count == 1 ? tr("Take it over") : tr("Take them")
        default: return tr("No")
        }
    }

    func text(person: String) -> String {
        let v: [String: Any] = ["person": person, "n": count, "name": name]
        switch state {
        case "sent":
            return count == 1 ? tr("Waiting for {person} to take {n} archived chat of {name}.", v)
                : tr("Waiting for {person} to take {n} archived chats of {name}.", v)
        case "incoming":
            return count == 1 ? tr("{person} offers you {n} archived chat of {name}. It stays archived.", v)
                : tr("{person} offers you {n} archived chats of {name}. They stay archived.", v)
        default:
            return count == 1 ? tr("{n} archived chat of {name} is still yours. Offer it to {person}: it stays archived.", v)
                : tr("{n} archived chats of {name} are still yours. Offer them to {person}: they stay archived.", v)
        }
    }
}

/// The offers with their buttons. The parent keeps the list (`loadsBotArchives`) and shows this only while it has rows,
/// so nothing left behind takes no space, also in a List.
struct BotArchiveOffers: View {
    let rows: [BotArchiveOffer]
    @Binding var all: [BotArchiveOffer]
    @EnvironmentObject var store: Store
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(rows) { row in
                VStack(alignment: .leading, spacing: 8) {
                    Text(row.text(person: store.personName(row.other) ?? row.other))
                        .font(.subheadline).foregroundStyle(Palette.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 8) {
                        ForEach(row.actions, id: \.self) { action in
                            if action == "offer" || action == "accept" {
                                Button(row.label(action)) { Task { await answer(action, row.token) } }
                                    .buttonStyle(InkButtonStyle())
                            } else {
                                Button(row.label(action)) { Task { await answer(action, row.token) } }
                                    .buttonStyle(.bordered)
                            }
                        }
                        if busy { ShimmerMark() }
                    }
                    .disabled(busy || store.offline)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(Palette.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            if let error { Text(error).font(.footnote).foregroundStyle(Palette.danger) }
        }
    }

    private func answer(_ action: String, _ token: String) async {
        guard let api = store.api, !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            all = try await api.answerBotArchives(action, token: token)
            if action == "accept" { await store.refresh() }
        } catch {
            self.error = error.localizedDescription
            if let list = try? await api.botArchives() { all = list }
        }
    }
}

/// One Bot's offer at the top of its chat.
struct BotArchiveBar: View {
    let botId: String
    @State private var all: [BotArchiveOffer] = []

    var body: some View {
        let rows = all.filter { $0.bot == botId }
        VStack(spacing: 0) {
            if !rows.isEmpty { BotArchiveOffers(rows: rows, all: $all).padding(.horizontal, 12).padding(.vertical, 6) }
        }
        .frame(maxWidth: .infinity)
        .loadsBotArchives($all)
    }
}

private struct BotArchiveLoader: ViewModifier {
    @Binding var all: [BotArchiveOffer]
    @EnvironmentObject var store: Store

    func body(content: Content) -> some View {
        content.task(id: "\(store.me?.person ?? "") \(store.multiplayer) \(store.offline)") {
            guard store.multiplayer, !store.offline, let api = store.api else { return }
            // An older server has no such call: nothing to show.
            if let list = try? await api.botArchives() { all = list }
        }
    }
}

extension View {
    /// Reads the archived chats earlier Bot handovers left behind, on a shared server only.
    func loadsBotArchives(_ all: Binding<[BotArchiveOffer]>) -> some View { modifier(BotArchiveLoader(all: all)) }
}
