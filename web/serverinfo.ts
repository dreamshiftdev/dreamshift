// The server's state in a few words: the Server page of the phone apps (iPhone ServerView, Android ServerPage) and
// the desktop app's Settings › General › Server. One rule, the same cases everywhere (serverinfo.cases.json, run by
// web/serverinfo.test.ts, ios/TaskdeskTests/ServerInfoTests.swift and Android's ServerInfoTest): change them together.

/** What the phone and the web know of a server's updates (GET /api/server-update, the fields the words need). */
export type UpdateFacts = { installed?: boolean; state?: string; pending?: boolean; auto?: boolean };
export type Tone = "ok" | "now" | "warn";
import { t as tr } from "./i18n.ts";

/** The update state as a badge: "Up to date", "Updating…", "New version waits", "Last update failed", … */
export function updateLabel(s: UpdateFacts | null | undefined): { text: string; tone: Tone } | null {
  const u = updateLabelEn(s);
  return u && { ...u, text: tr(u.text) };
}

/** The same in English (the words the rules compare). */
function updateLabelEn(s: UpdateFacts | null | undefined): { text: string; tone: Tone } | null {
  if (!s) return null;
  if (!s.installed) return { text: "Not set up", tone: "warn" }; // i18n-ignore (English for the rules; updateLabel translates)
  if (s.pending) return { text: "Starting…", tone: "now" }; // i18n-ignore (English for the rules; updateLabel translates)
  switch (s.state) {
    case "updating":
      return { text: "Updating…", tone: "now" }; // i18n-ignore (English for the rules; updateLabel translates)
    case "waiting":
      return { text: "New version waits", tone: "now" }; // i18n-ignore (English for the rules; updateLabel translates)
    case "failed":
      return { text: "Last update failed", tone: "warn" }; // i18n-ignore (English for the rules; updateLabel translates)
    case "off":
      return { text: "Paused", tone: "warn" }; // i18n-ignore (English for the rules; updateLabel translates)
    default:
      return { text: "Up to date", tone: "ok" }; // i18n-ignore (English for the rules; updateLabel translates)
  }
}

/** The server's update state with the times of its last run (GET /api/server-update). */
export type UpdateRun = UpdateFacts & { running?: string; checkedAt?: number; updatedAt?: number };

/**
 * Where an Update now stands, for the note on the phone apps' Server page: `before` is the answer to the ask (the
 * server's state then), `s` the state read since. A result counts only when the server's own times moved past
 * `before` or another commit runs (as web/updateprogress.ts serverFeed). A run with nothing new ends on "up to date"
 * and restarts nothing (#1324). Tone `now` while it runs: the page keeps reading the state until it is ok or warn.
 */
export function updateNowNote(before: UpdateRun | null | undefined, s: UpdateRun | null | undefined): { text: string; tone: Tone } {
  const u = updateNowNoteEn(before, s);
  return { ...u, text: tr(u.text) };
}

function updateNowNoteEn(before: UpdateRun | null | undefined, s: UpdateRun | null | undefined): { text: string; tone: Tone } {
  const looking = { text: "Looking for the newest version…", tone: "now" as const }; // i18n-ignore (English for the rules; updateNowNote translates)
  if (!s || s.pending) return looking;
  const fresh = (t: number | undefined, was: number | undefined) => !!t && t > (was ?? 0);
  const done = s.state === "current" || s.state === "updated";
  if (done && before?.running && s.running && s.running !== before.running) return { text: "The new version is installed", tone: "ok" }; // i18n-ignore (English for the rules; updateNowNote translates)
  if (s.state === "updating") return { text: "Update started. Working tasks resume after the restart.", tone: "now" }; // i18n-ignore (English for the rules; updateNowNote translates)
  if (s.state === "waiting") return { text: "Waiting for a moment without a working task…", tone: "now" }; // i18n-ignore (English for the rules; updateNowNote translates)
  if (s.state === "failed" && fresh(s.checkedAt, before?.checkedAt)) return { text: "The last update failed", tone: "warn" }; // i18n-ignore (English for the rules; updateNowNote translates)
  if (s.state === "updated" && fresh(s.updatedAt, before?.updatedAt)) return { text: "The new version is installed", tone: "ok" }; // i18n-ignore (English for the rules; updateNowNote translates)
  if (done && fresh(s.checkedAt, before?.checkedAt)) return { text: "Taskdesk is up to date on this server", tone: "ok" }; // i18n-ignore (English for the rules; updateNowNote translates)
  return looking;
}

/** How far it is behind the newest Taskdesk of its channel; null when it is not behind (or nobody knows). */
export function behindLabel(b: { commits?: number } | null | undefined): string | null {
  const n = b?.commits ?? 0;
  if (n <= 0) return null;
  return n === 1 ? tr("{n} change behind", { n }) : tr("{n} changes behind", { n });
}

/** The Settings row's short state: offline first, then an update that needs a look, then far behind, else Connected. */
export function serverSummary(f: { offline?: boolean; update?: UpdateFacts | null; behind?: { commits?: number; stale?: boolean } | null }): string {
  if (f.offline) return tr("Offline");
  const u = updateLabelEn(f.update);
  if (u && u.text !== "Up to date" && u.text !== "Not set up" && u.text !== "Paused") return tr(u.text);
  if (f.behind?.stale) return behindLabel(f.behind) ?? tr("Connected");
  return tr("Connected");
}

/**
 * An app's version as every app shows it (docs/RELEASING.md, "Version names"): the Taskdesk version, the same on the
 * server, the desktop app, the iPhone and Android, and the build that counts up per platform: "0.3.3 (build 195)".
 * Null without a version.
 */
export function appVersionLabel(version: string | null | undefined, build: string | number | null | undefined): string | null {
  if (!version) return null;
  return build === null || build === undefined || build === "" ? version : tr("{version} (build {build})", { version, build: String(build) });
}

/** The server's (or this computer's service's) version: the Taskdesk version and the commit it runs, its build. */
export function serverVersionLabel(version: string | null | undefined, commit: string | null | undefined): string | null {
  const c = commit ? commit.slice(0, 7) : "";
  if (!version) return c || null;
  return c ? `${version} · ${c}` : version;
}

/** How the app reaches the server: its own node on the Taskdesk network, or Tailscale. */
export function connectionWord(mesh: boolean): string {
  return mesh ? tr("Taskdesk network") : "Tailscale";
}

/** The banner of the release before Tailscale goes (TAS-298): a device that reaches the server over Tailscale is told
 *  to join the Taskdesk network, the only way in from the next release on. Remove with the Tailscale code (PR B). */
export function tailscaleNotice(tailscale: boolean): string | null {
  return tailscale ? tr("Taskdesk stops supporting Tailscale with the next release. Join this server's Taskdesk network now: on a device that is in already, make a code in Settings › Places › Taskdesk network.") : null;
}
