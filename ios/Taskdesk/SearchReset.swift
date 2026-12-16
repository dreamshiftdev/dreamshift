import SwiftUI
import UIKit

/// A search field belongs to its tab's navigation controller, which iOS keeps alive while another tab is open. On an
/// unfolded iPhone Duo, a search bar left active through a tab switch or a posture change can leave its Liquid Glass
/// capsule and circle behind at the bottom of the screen over the task list and Reply box (#2712).
/// Every searchable page uses `.resettableSearchable(...)` so search is dismissed both in SwiftUI and in UIKit
/// whenever the tab or the Duo posture changes.
@MainActor
final class SearchReset: ObservableObject {
    static let shared = SearchReset()

    /// Bumped when the tab or Duo posture changes.
    @Published private(set) var token = 0

    func clear() {
        token &+= 1
        Self.dismissActiveSearchControllers()
    }

    /// Walks all connected windows' view controllers (including hidden tabs of a UITabBarController) and deactivates
    /// any still-active `UISearchController` so no search platter can outlive a tab or posture switch.
    static func dismissActiveSearchControllers() {
        for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
            for window in scene.windows {
                if let root = window.rootViewController {
                    dismissSearch(in: root)
                }
            }
        }
    }

    static func dismissSearch(in vc: UIViewController) {
        if let sc = vc.navigationItem.searchController, sc.isActive {
            sc.isActive = false
        }
        for child in vc.children {
            dismissSearch(in: child)
        }
        if let presented = vc.presentedViewController {
            dismissSearch(in: presented)
        }
    }
}

/// Applies `.searchable` with an inner reset modifier so `@Environment(\.dismissSearch)` reads the search environment
/// injected by `.searchable` (an outer modifier would get a no-op `dismissSearch`).
private struct ResettableSearchable: ViewModifier {
    @Binding var text: String
    let placement: SearchFieldPlacement
    let prompt: Text?

    func body(content: Content) -> some View {
        content
            .modifier(DismissSearchOnReset(text: $text))
            .searchable(text: $text, placement: placement, prompt: prompt)
    }
}

/// Dismisses the active search interaction and clears its query on tab/posture reset or when the page disappears.
private struct DismissSearchOnReset: ViewModifier {
    @Environment(\.dismissSearch) private var dismissSearch
    @ObservedObject private var reset = SearchReset.shared
    @Binding var text: String

    func body(content: Content) -> some View {
        content
            .onChange(of: reset.token) { _, _ in
                dismissSearch()
                if !text.isEmpty { text = "" }
            }
            .onDisappear {
                dismissSearch()
            }
    }
}

extension View {
    /// A search field that dismisses on tab switches, Duo posture changes, and page disappear (#2712).
    func resettableSearchable(
        text: Binding<String>,
        placement: SearchFieldPlacement = .automatic,
        prompt: String? = nil
    ) -> some View {
        modifier(ResettableSearchable(text: text, placement: placement, prompt: prompt.map { Text($0) }))
    }
}
