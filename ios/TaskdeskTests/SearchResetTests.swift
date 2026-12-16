import UIKit
import XCTest
@testable import Taskdesk

/// Verifies that `SearchReset` bumps its reset token and deactivates nested `UISearchController` instances
/// across tabs and navigation controllers so no glass search capsule survives a tab or Duo posture switch (#2712).
@MainActor
final class SearchResetTests: XCTestCase {
    func testClearBumpsToken() {
        let reset = SearchReset.shared
        let before = reset.token
        reset.clear()
        XCTAssertEqual(reset.token, before &+ 1)
    }

    func testDismissSearchWalksNestedTabAndNavControllers() {
        final class FakeSearchController: UISearchController {
            var activeFlag = true
            override var isActive: Bool {
                get { activeFlag }
                set { activeFlag = newValue }
            }
        }

        let sc = FakeSearchController(searchResultsController: nil)
        let leaf = UIViewController()
        leaf.navigationItem.searchController = sc
        let nav = UINavigationController(rootViewController: leaf)
        let tabs = UITabBarController()
        tabs.viewControllers = [UIViewController(), nav]

        XCTAssertTrue(sc.isActive)
        SearchReset.dismissSearch(in: tabs)
        XCTAssertFalse(sc.isActive)
    }
}
