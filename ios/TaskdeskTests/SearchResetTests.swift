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

    /// Keeps direct `.searchable` out of iOS pages: every page must use `.resettableSearchable` (SearchReset.swift)
    /// so search is dismissed on tab/posture resets and page disappear (#2712).
    func testEverySearchablePageUsesResettableSearchable() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Taskdesk")
        let files = try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "swift" && $0.lastPathComponent != "SearchReset.swift" }
        for file in files {
            let source = try String(contentsOf: file, encoding: .utf8)
            XCTAssertFalse(source.contains(".searchable("),
                           "\(file.lastPathComponent) uses .searchable instead of .resettableSearchable")
        }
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
