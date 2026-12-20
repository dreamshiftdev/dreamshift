// When the welcome tour's permissions screen opens Cua Driver's permission flow by itself:
// once the person started the Cua Driver install on that screen (its Install button), the install's end opens the
// same thing Allow… does (askPermission('cua') in web/AllowMac.tsx: the exact Privacy pane with the desktop app's
// drag helper, native/allowpanel.swift, rules in electron/allowpanel.cjs), so nobody has to press Allow by hand.
// Allow… stays as the fallback when that window was closed or failed.
//
// Mac only, on purpose: Cua Driver's two switches (Accessibility, Screen Recording) are macOS permissions; Windows and
// Linux have nothing to allow, and the phone apps never show this screen (no Cua Driver on a phone).
//
// The rule, pure for web/cuaautoallow.test.ts:
//   - armed only by an install the person started on this screen in this page load (never by an app start, a reload
//     or a Cua Driver that was already there);
//   - waits while anything is still busy (the click being handled, the install running, Cua Driver not seen yet);
//   - opens once: every verdict other than `wait` ends the arming, so it never loops;
//   - never opens when both switches are already on (macOS keeps them for Cua AI's signed app across reinstalls);
//   - a failed install disarms (Retry starts a new install, which arms again).

export type AutoAllowInput = {
  /** An install started on this screen and not yet answered by an open or a disarm. */
  armed: boolean;
  /** Cua Driver as last read; null while unknown. */
  cua: { installed: boolean; accessibility: boolean; screenRecording: boolean } | null;
  /** The install's state from /api/install (or the Mac app on a server). */
  installState?: 'waiting' | 'running' | 'done' | 'present' | 'failed' | 'missing' | null | string;
  /** A click on the row is still being handled. */
  pending: boolean;
};

/** `open`: open the permission flow now (and disarm); `disarm`: nothing to open, stop watching; `wait`: not yet. */
export type AutoAllowVerdict = 'open' | 'disarm' | 'wait';

export function autoAllow({ armed, cua, installState, pending }: AutoAllowInput): AutoAllowVerdict {
  if (!armed) return 'wait';
  if (installState === 'failed') return 'disarm';
  if (pending || installState === 'waiting' || installState === 'running' || !cua || !cua.installed) return 'wait';
  return cua.accessibility && cua.screenRecording ? 'disarm' : 'open';
}
