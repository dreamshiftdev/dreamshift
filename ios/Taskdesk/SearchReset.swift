import SwiftUI

/// A search field belongs to its tab's navigation controller, which iOS keeps alive while another tab is open. On an
/// unfolded iPhone Duo a search bar left active through a tab switch or a pose change was drawn as empty glass over the
/// task list and the reply box (#2712). Every searchable page dismisses any active search when either happens.
final class SearchReset: ObservableObject {
    static let shared = SearchReset()

    /// Bumped when the person changes tab or the Duo changes pose. A page watches this, not the tab: search can also
    /// be active on a page pushed inside a tab.
    @Published private(set) var token = 0

    func clear() { token &+= 1 }
}

/// The `.searchable` every page uses so an active search cannot outlive the tab or posture that opened it.
private struct ResettableSearchable: ViewModifier {
    @Binding var text: String
    let placement: SearchFieldPlacement
    let prompt: Text?

    func body(content: Content) -> some View {
        content
            .searchable(text: $text, placement: placement, prompt: prompt)
            // `dismissSearch` is only in the environment below the `.searchable` this adds.
            .modifier(DismissSearchOnReset(text: $text))
    }
}

/// Dismisses the search interaction (without hiding the search field itself) and clears its query.
private struct DismissSearchOnReset: ViewModifier {
    @Environment(\.dismissSearch) private var dismissSearch
    @ObservedObject private var reset = SearchReset.shared
    @Binding var text: String

    func body(content: Content) -> some View {
        content.onChange(of: reset.token) { _, _ in
            dismissSearch()
            if !text.isEmpty { text = "" }
        }
    }
}

extension View {
    /// A search field that closes on a tab or Duo pose change, leaving no system bar behind (#2712).
    func resettableSearchable(
        text: Binding<String>,
        placement: SearchFieldPlacement = .automatic,
        prompt: Text? = nil
    ) -> some View {
        modifier(ResettableSearchable(text: text, placement: placement, prompt: prompt))
    }
}
