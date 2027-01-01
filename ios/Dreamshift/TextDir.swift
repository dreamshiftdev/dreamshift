import SwiftUI

/// Text direction of a message's blocks (Markdown.swift): a block reads in the direction of its first letter, so
/// Arabic, Hebrew, Persian and Urdu text starts on the right, with its full stop or colon on its own side. Code does
/// not count. The same rule as web/bidi.ts and the Android app's Markdown.
enum TextDir {
    /// The right-to-left scripts the app sees: Arabic (Persian and Urdu too), Hebrew, Syriac, Thaana, N'Ko, Adlam.
    private static func isRtl(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x0590...0x05FF, 0x0600...0x06FF, 0x0700...0x074F, 0x0750...0x077F,
             0x0780...0x07BF, 0x07C0...0x07FF, 0x0800...0x083F, 0x0840...0x085F,
             0x08A0...0x08FF, 0xFB1D...0xFDFF, 0xFE70...0xFEFF: return true
        default: return false
        }
    }

    /// The direction from the first letter of `text`; nil when it has no letter at all (digits, punctuation), so the
    /// block keeps the direction around it.
    static func of(_ text: String) -> LayoutDirection? {
        for scalar in text.unicodeScalars {
            guard CharacterSet.letters.contains(scalar) else { continue }
            return isRtl(scalar) ? .rightToLeft : .leftToRight
        }
        return nil
    }

    /// The direction of a block of a message, where inline code and code blocks do not decide it.
    static func ofMarkdown(_ text: String) -> LayoutDirection? {
        of(text.replacingOccurrences(of: "`[^`\n]*`", with: " ", options: .regularExpression))
    }
}

extension View {
    /// The block's own direction, when its first letter gives one.
    @ViewBuilder func textDirection(_ dir: LayoutDirection?) -> some View {
        if let dir { environment(\.layoutDirection, dir) } else { self }
    }
}
