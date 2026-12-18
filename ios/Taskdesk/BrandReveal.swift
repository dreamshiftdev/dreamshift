import SwiftUI
import UIKit

/// v0.6.0 brand & rebrand reveal rules (shared with web/brand.ts and Android BrandReveal.kt via web/brand.cases.json).
/// Existing users updating from Taskdesk keep the primary Taskdesk icon until the one-time reveal finishes, then switch
/// to the Dreamshift Obsidian Corona alternate icon (`DreamshiftIcon`). Fresh installs start directly as Dreamshift.
enum Brand: String, Equatable, Decodable {
    case taskdesk
    case dreamshift
}

enum BrandOverride: String, Equatable, Decodable {
    case reveal
    case taskdesk
    case dreamshift
}

struct BrandDecision: Equatable {
    var brand: Brand
    var showReveal: Bool
}

enum BrandRules {
    static func decide(existingUser: Bool, revealed: Bool, override: BrandOverride? = nil) -> BrandDecision {
        if override == .reveal { return BrandDecision(brand: .taskdesk, showReveal: true) }
        if override == .taskdesk { return BrandDecision(brand: .taskdesk, showReveal: false) }
        if override == .dreamshift { return BrandDecision(brand: .dreamshift, showReveal: false) }
        if revealed { return BrandDecision(brand: .dreamshift, showReveal: false) }
        if !existingUser { return BrandDecision(brand: .dreamshift, showReveal: false) }
        return BrandDecision(brand: .taskdesk, showReveal: true)
    }

    static func parseOverride(_ raw: String?) -> BrandOverride? {
        guard let v = raw?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !v.isEmpty else { return nil }
        return BrandOverride(rawValue: v)
    }
}

/// Switches the home screen app icon on iOS via UIApplication.setAlternateIconName and persists completion locally.
@MainActor
enum BrandIcon {
    static let alternateName = "DreamshiftIcon"
    static let revealedKey = "taskdesk.brandRevealed"
    static let freshKey = "taskdesk.brandFreshInstall"

    static var isRevealedLocally: Bool {
        get { UserDefaults.standard.bool(forKey: revealedKey) }
        set { UserDefaults.standard.set(newValue, forKey: revealedKey) }
    }

    static var isFreshInstall: Bool {
        get { UserDefaults.standard.bool(forKey: freshKey) }
        set { UserDefaults.standard.set(newValue, forKey: freshKey) }
    }

    /// Switches to the Dreamshift Obsidian Corona alternate app icon once the reveal completes.
    static func switchToDreamshift() {
        let app = UIApplication.shared
        guard app.supportsAlternateIcons, app.alternateIconName != alternateName else { return }
        app.setAlternateIconName(alternateName) { _ in }
    }

    static func debugOverride() -> BrandOverride? {
        #if DEBUG
        if let raw = UserDefaults.standard.string(forKey: "brandReveal") {
            if raw == "1" || raw.lowercased() == "true" { return .reveal }
            return BrandRules.parseOverride(raw)
        }
        #endif
        return nil
    }
}

/// Presents the one-time v0.6.0 rebrand reveal over the paired app for existing Taskdesk users.
struct BrandRevealGate: ViewModifier {
    let store: Store
    @State private var show = false
    @State private var overrideMode: BrandOverride? = BrandIcon.debugOverride()
    @State private var evaluated = false

    func body(content: Content) -> some View {
        content
            .fullScreenCover(isPresented: $show) {
                BrandRevealView {
                    completeReveal()
                }
            }
            .task { await evaluate() }
            .onChange(of: store.me?.brandRevealed) { _, _ in
                Task { await evaluate() }
            }
    }

    @MainActor
    private func evaluate() async {
        guard !evaluated else { return }
        // In debug preview mode (-brandReveal), show immediately without waiting for network.
        if let ov = overrideMode {
            let d = BrandRules.decide(existingUser: true, revealed: BrandIcon.isRevealedLocally, override: ov)
            evaluated = true
            show = d.showReveal
            return
        }
        guard let p = store.pairing else { return }
        // Demo mode does not trigger the rebrand reveal unless explicitly forced via debug override.
        if p.isDemo {
            evaluated = true
            return
        }
        // Wait briefly for /api/me if it has not landed yet so we honor cross-device server state.
        let serverRevealed = store.me?.brandRevealed == true
        let existingUser = !BrandIcon.isFreshInstall
        let d = BrandRules.decide(existingUser: existingUser, revealed: BrandIcon.isRevealedLocally || serverRevealed, override: nil)
        evaluated = true
        if d.showReveal {
            show = true
        } else if d.brand == .dreamshift, BrandIcon.isRevealedLocally || serverRevealed {
            BrandIcon.isRevealedLocally = true
        }
    }

    @MainActor
    private func completeReveal() {
        show = false
        if overrideMode == .reveal {
            overrideMode = .dreamshift
            return
        }
        BrandIcon.isRevealedLocally = true
        BrandIcon.switchToDreamshift()
        if let api = store.api, store.pairing?.isDemo == false {
            Task { try? await api.setBrandRevealed(true) }
        }
    }
}

/// Full-screen v0.6.0 rebrand reveal: Taskdesk mark transitions calmly to Dreamshift's Obsidian Corona & serif wordmark.
struct BrandRevealView: View {
    let onComplete: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var phase: Int = 0 // 0 = intro, 1 = eclipse, 2 = settled

    var body: some View {
        ZStack {
            Palette.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                Spacer(minLength: 24)
                ZStack {
                    Circle()
                        .fill(
                            RadialGradient(
                                colors: [
                                    Palette.warn.opacity(phase >= 1 ? (phase == 1 ? 0.34 : 0.22) : 0),
                                    Palette.warn.opacity(0),
                                ],
                                center: .center,
                                startRadius: 8,
                                endRadius: 118
                            )
                        )
                        .frame(width: 236, height: 236)
                        .scaleEffect(phase == 1 ? 1.06 : phase >= 2 ? 0.96 : 0.72)

                    Image("brand-taskdesk")
                        .resizable()
                        .scaledToFit()
                        .frame(width: 96, height: 96)
                        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                        .opacity(phase == 0 ? 1 : 0)
                        .scaleEffect(phase == 0 ? 1 : 0.78)

                    Image("brand-dreamshift")
                        .resizable()
                        .scaledToFit()
                        .frame(width: 96, height: 96)
                        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                        .opacity(phase >= 1 ? 1 : 0)
                        .scaleEffect(phase >= 1 ? 1 : 0.84)
                        .offset(y: phase >= 1 ? 0 : 8)
                }
                .padding(.bottom, 20)
                .accessibilityHidden(true)

                Text(tr("Taskdesk is now"))
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Palette.inkMuted)
                    .opacity(phase >= 1 ? 1 : 0)
                    .offset(y: phase >= 1 ? 0 : 6)
                    .padding(.bottom, 4)

                ZStack {
                    Text("Taskdesk") // i18n-ignore: product name
                        .font(.system(size: 34, weight: .semibold))
                        .tracking(-0.6)
                        .foregroundStyle(Palette.ink)
                        .opacity(phase == 0 ? 1 : 0)
                        .offset(y: phase == 0 ? 0 : -8)

                    Text("Dreamshift") // i18n-ignore: product name
                        .font(.system(size: 34, weight: .semibold, design: .serif))
                        .tracking(-0.85)
                        .foregroundStyle(Palette.ink)
                        .opacity(phase >= 1 ? 1 : 0)
                        .offset(y: phase >= 1 ? 0 : 10)
                }
                .padding(.bottom, 12)

                Text(tr("Same chats, agents, and settings — a new name and mark."))
                    .font(.body)
                    .foregroundStyle(Palette.inkMuted)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 320)
                    .opacity(phase >= 2 ? 1 : 0)
                    .offset(y: phase >= 2 ? 0 : 8)
                    .padding(.bottom, 28)

                Button(tr("Continue to Dreamshift")) {
                    onComplete()
                }
                .buttonStyle(InkButtonStyle(large: true))
                .opacity(phase >= 2 ? 1 : 0)
                .offset(y: phase >= 2 ? 0 : 8)
                .disabled(phase < 2)

                Spacer(minLength: 24)
            }
            .padding(.horizontal, 28)
        }
        .accessibilityElement(children: .contain)
        .task {
            if reduceMotion {
                phase = 2
                return
            }
            try? await Task.sleep(for: .milliseconds(750))
            withAnimation(.easeOut(duration: 0.78)) { phase = 1 }
            try? await Task.sleep(for: .milliseconds(1050))
            withAnimation(.easeOut(duration: 0.5)) { phase = 2 }
        }
    }
}
