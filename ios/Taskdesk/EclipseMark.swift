import SwiftUI

// Eclipse Rising: the Dreamshift icon in motion, for the screens where the app connects to a server (the same parts
// as web/EclipseMark.tsx and Android's EclipseMark: an Obsidian sphere rises through a round window, the solar corona
// opens behind it, then breathes). The shimmering line of text under it stays (docs/ui.md "Loading and motion").
// Reduce Motion: the finished picture, nothing moves.

struct EclipseMark: View {
    var size: CGFloat = 72
    /// `false`: the sphere stays low and there is no corona (cannot connect).
    var active = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var risen = false
    @State private var breathing = false

    var body: some View {
        let done = risen || reduceMotion || !active
        ZStack {
            Circle()
                .fill(RadialGradient(
                    colors: [
                        // design-lint: allow official Dreamshift corona artwork (web/css/eclipse.css)
                        Color(hex: 0xFFF5C4), Color(hex: 0xFFC24D), Color(hex: 0xF56E1E), Color(hex: 0xBA3410), Color(hex: 0x4A1109).opacity(0),
                    ],
                    center: .center, startRadius: 0, endRadius: size * 0.95 / 2 * 1.6))
                .frame(width: size * 1.6, height: size * 1.6)
                .opacity(active ? (done ? (breathing ? 0.78 : 0.95) : 0) : 0.18)
                .scaleEffect(active ? (done ? (breathing ? 1.07 : 1) : 0.35) : 0.7)
            Circle()
                .fill(Color(hex: 0x090B12)) // design-lint: allow official Dreamshift Obsidian
                .frame(width: size * 0.64, height: size * 0.64)
                .offset(x: done && active ? -size * 0.09 : -size * 0.27, y: done ? (active ? size * 0.10 : size * 0.38) : size * 0.77)
                .frame(width: size, height: size)
                .clipShape(Circle())
        }
        .frame(width: size, height: size)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(Loading.waitLabel))
        .onAppear {
            guard active, !reduceMotion else { return }
            withAnimation(.timingCurve(0.16, 1, 0.3, 1, duration: 2.4)) { risen = true }
            withAnimation(.easeInOut(duration: 3.2).delay(2.4).repeatForever(autoreverses: true)) { breathing = true }
        }
    }
}
