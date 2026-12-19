import SwiftUI
import UIKit
import XCTest
@testable import Dreamshift

/// Verifies every major cell kind renders inside a bare `UIHostingConfiguration` wrapped in `ChatCellRoot`
/// (re-injecting Store, openURL, locale, openChatMedia and tint) without missing-environment crashes (pitfall 1).
@MainActor
final class ChatCellEnvironmentTests: XCTestCase {
    func testCellKindsMeasureInsideBareUIHostingConfiguration() {
        let store = Store()
        let actions = ChatRowActions()
        let env = ChatCellEnvironment(
            store: store,
            openURL: OpenURLAction { _ in .handled },
            locale: Locale(identifier: "en_US"),
            openChatMedia: { _, _ in }
        )

        var msgWithMedia = ChatEvent(id: "m1", at: 1, kind: "assistant", text: "Here is an update.")
        msgWithMedia.media = ["/media/sample.png"]
        let samples: [ChatRow] = [
            .event(ChatEvent(id: "u1", at: 1, kind: "user", text: "Hello there", by: "person")),
            .event(msgWithMedia),
            .event(ChatEvent(id: "k1", at: 2, kind: "ask", question: "Continue?")),
            .event(ChatEvent(id: "d1", at: 3, kind: "done", summary: "All done.")),
            .event(ChatEvent(id: "n1", at: 4, kind: "error", text: "Timed out")),
            .event(ChatEvent(id: "c1", at: 5, kind: "compact", before: 12000, after: 4000, trigger: "auto")),
            .tools([ChatEvent(id: "t1", at: 6, kind: "tool", name: "Read", label: "Read file")]),
            .turn(id: "turn-1", rows: [], ms: 2500, stopped: false),
        ]

        let cell = UICollectionViewCell(frame: CGRect(x: 0, y: 0, width: 358, height: 100))
        for row in samples {
            cell.contentConfiguration = UIHostingConfiguration {
                ChatCellRoot(env: env) {
                    ChatRowCell(row: row, inputs: ChatRowInputs(), actions: actions)
                }
            }
            .margins(.all, 0)
            .minSize(width: 0, height: 0)
            .background(.clear)

            cell.layoutIfNeeded()
            let size = cell.contentView.systemLayoutSizeFitting(
                CGSize(width: 358, height: UIView.layoutFittingCompressedSize.height),
                withHorizontalFittingPriority: .required,
                verticalFittingPriority: .fittingSizeLevel
            )
            XCTAssertGreaterThan(size.height, 0, "row \(row.id) should measure non-zero height")
        }
    }
}
