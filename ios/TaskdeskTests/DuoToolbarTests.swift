import XCTest
@testable import Taskdesk

/// The iPhone Duo's bars must survive a pose change without leaving empty glass behind (#2712). The leading chat
/// button is one item in both poses, and a search bar closes when the tab or the size class changes.
final class DuoToolbarTests: XCTestCase {
    func testLeadingButtonIsOneItemInBothPostures() {
        let closed = DuoLeadingButton.make(
            split: false,
            columns: .all,
            pageTitle: "Later",
            chats: "Chats",
            showList: "Show the list",
            chatFullWidth: "Chat full width"
        )
        XCTAssertEqual(closed.action, .back)
        XCTAssertEqual(closed.title, "Later")
        XCTAssertEqual(closed.systemImage, "chevron.backward")
        XCTAssertEqual(closed.shortcutKey, "[")
        XCTAssertEqual(closed.shortcutModifiers, .command)

        let openDetail = DuoLeadingButton.make(
            split: true,
            columns: .detailOnly,
            pageTitle: "Later",
            chats: "Chats",
            showList: "Show the list",
            chatFullWidth: "Chat full width"
        )
        XCTAssertEqual(openDetail.action, .toggleList)
        XCTAssertEqual(openDetail.title, "Show the list")
        XCTAssertEqual(openDetail.systemImage, "arrow.down.right.and.arrow.up.left")
        XCTAssertEqual(openDetail.shortcutKey, "s")
        XCTAssertEqual(openDetail.shortcutModifiers, [.control, .command])

        let openBoth = DuoLeadingButton.make(
            split: true,
            columns: .all,
            pageTitle: "Later",
            chats: "Chats",
            showList: "Show the list",
            chatFullWidth: "Chat full width"
        )
        XCTAssertEqual(openBoth.action, .toggleList)
        XCTAssertEqual(openBoth.title, "Chat full width")
        XCTAssertEqual(openBoth.systemImage, "arrow.up.left.and.arrow.down.right")
        XCTAssertEqual(openBoth.shortcutKey, "s")
        XCTAssertEqual(openBoth.shortcutModifiers, [.control, .command])
    }

    func testClosedPoseUsesChatsTitleOnTheChatList() {
        let button = DuoLeadingButton.make(
            split: false,
            columns: .all,
            pageTitle: "",
            chats: "Chats",
            showList: "Show the list",
            chatFullWidth: "Chat full width"
        )
        XCTAssertEqual(button.title, "Chats")
    }

    func testClearBumpsSearchResetToken() {
        let reset = SearchReset.shared
        let before = reset.token
        reset.clear()
        XCTAssertEqual(reset.token, before &+ 1)
    }
}
