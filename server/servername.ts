// The server's name as people see it (Settings › Environments, the place pickers, the server switcher, the phone apps):
// "<name>'s server", where <name> is the name the person who set the server up gave in the welcome tour ("Your name",
// onboarding.ts `hello`). Computed when read, never stored: every server that still showed its automatic host name
// (os.hostname(), often a provider's "ubuntu-4gb-fsn1-1") shows the new name at once, and a later change of the name in
// Settings › Profile follows. Places a person added and named themselves (places.json) keep their own names.
// Outside server mode the machine stays "This computer". `hubName()` (mode.ts) stays the host name for the agents' texts.
import { isServer } from './mode.ts';
import { RESERVED_NAMES, cleanName, isMultiplayer, listPeople } from './people.ts';
import { getSettings, type Language } from './settings.ts';
// Shared with the translator, so an activity row names the server the same.
import { OWNED, SERVER_WORD } from '../web/i18n/server.ts';

const NO_NAME: Record<Language, string> = { en: 'Your server', de: 'Dein Server', es: 'Tu servidor', fr: 'Votre serveur', ja: 'お使いのサーバー' };

/** A login or service name is no person's name ("root", "taskdesk", "ubuntu"): then the label has none. */
export const NOT_A_NAME = new Set([...RESERVED_NAMES, 'root', 'ubuntu', 'debian', 'fedora', 'user', 'server']);

/**
 * The name of the person who set this server up: on a shared server the first admin in people.json (the one the
 * install made; people are kept in the order they were added), else the server's own settings (the welcome tour's
 * name, or the guess settings.ts makes from git's user.name). Null when there is no usable name.
 */
export function ownerName(): string | null {
  let name = '';
  try {
    if (isMultiplayer()) name = listPeople().find((p) => p.admin)?.name ?? '';
    else name = getSettings(null).name;
  } catch {
    name = '';
  }
  const clean = cleanName(name);
  return clean && !NOT_A_NAME.has(clean.toLowerCase()) ? clean : null;
}

/** "Alex's server" / "Alex' Server" (German, after s, x, z: "Alexs Server" is wrong, so "Max' Server"); "Your server" without a name. Outside server mode "This computer". */
export function serverLabel(lang: Language = 'en', owner: string | null = ownerName()): string {
  if (!isServer()) return 'This computer';
  const l = lang in NO_NAME ? lang : 'en';
  return owner ? OWNED[l](owner, SERVER_WORD[l]) : NO_NAME[l];
}
