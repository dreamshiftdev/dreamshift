// The text of the computer's Touch ID sheet for a website login, a card, a key or a 1Password change (loginsmac.ts,
// macitemlogins.ts). macOS draws the sheet itself: "“Dreamshift Logins” wants to <reason>." in the computer's own
// language, every line bold. So the first line finishes macOS's sentence in that language, and the rest is one short
// line: who asks, how long, from which vault. The site comes first, since that is what the person checks; the
// agent's reason stays on the phone's popup.
import { execFileSync } from 'node:child_process';
import { UI_LANGUAGES, type Lang } from '../web/i18n/server.ts';

export type { Lang };

let lang: Lang | null = null;
/** The computer's language (macOS: the first of AppleLanguages) when it is one of the app's (shared/i18n/languages.json),
 *  else English; read once. */
export function macLang(): Lang {
  if (lang) return lang;
  let first = '';
  try {
    // Prints a plist array: ( "de-DE", "en-DE" ).
    first = execFileSync('defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).match(/[a-zA-Z]{2,3}(?:[-_][A-Za-z0-9]+)*/)?.[0] ?? '';
  } catch {
    first = process.env.LANG ?? '';
  }
  lang = UI_LANGUAGES.find((l) => new RegExp(`^${l.code}(?:[-_.]|$)`, 'i').test(first))?.code ?? 'en';
  return lang;
}
export const _setLang = (l: Lang | null) => void (lang = l);

const MANAGERS: Record<string, string> = { onepassword: '1Password', bitwarden: 'Bitwarden', keepassxc: 'KeePassXC', taskdesk: 'Dreamshift' };

/** "Work · 1Password": each vault once, with its password manager when known. */
export function sourceOf(vaults: { name: string; manager?: string }[]): string {
  return [...new Set(vaults.map((v) => [v.name, v.manager ? MANAGERS[v.manager] : undefined].filter(Boolean).join(' · ')))].join(', ');
}

/** Does a login's title only repeat its site ("Salesforce" for salesforce.com)? Then the sheet leaves it out (the
 *  phones' ApprovalFace.repeatsSite, same rule). */
export function repeatsSite(title: string, hosts: string[]): boolean {
  const t = title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (!t) return true;
  return hosts.some((h) => {
    const host = h.toLowerCase().replace(/^www\./, '');
    const parts = host.split('.');
    const name = (parts.length > 1 ? parts[parts.length - 2] : host).replace(/[^\p{L}\p{N}]/gu, '');
    return t === host.replace(/[^\p{L}\p{N}]/gu, '') || t === name;
  });
}

export function duration(minutes: number): string {
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;
}

/** The sheet's sentences by language. */
const SHEET: Record<Lang, { login: (sites: string) => string; pay: (sites: string, amount?: string) => string; onceApp: string; onceAgent: string; key: (sites: string) => string; change: string }> = {
  en: {
    login: (sites) => `Dreamshift: sign you in to ${sites}?`,
    pay: (sites, amount) => `Dreamshift: pay ${amount ? `${amount} ` : ''}on ${sites}?`,
    onceApp: 'One payment, Dreamshift presses pay',
    onceAgent: 'One payment, the agent presses pay',
    key: (sites) => `Dreamshift: let an agent use ${sites}?`,
    change: 'Dreamshift: change your 1Password?',
  },
  de: {
    login: (sites) => `Dreamshift: dich bei ${sites} anmelden?`,
    pay: (sites, amount) => `Dreamshift: ${amount ? `${amount} ` : ''}auf ${sites} bezahlen?`,
    onceApp: 'Eine Zahlung, Dreamshift drückt auf Bezahlen',
    onceAgent: 'Eine Zahlung, der Agent drückt auf Bezahlen',
    key: (sites) => `Dreamshift: einen Agenten ${sites} nutzen lassen?`,
    change: 'Dreamshift: dein 1Password ändern?',
  },
  es: {
    login: (sites) => `Dreamshift: ¿iniciar sesión en ${sites}?`,
    pay: (sites, amount) => `Dreamshift: ¿pagar ${amount ? `${amount} ` : ''}en ${sites}?`,
    onceApp: 'Un pago, Dreamshift pulsa pagar',
    onceAgent: 'Un pago, el agente pulsa pagar',
    key: (sites) => `Dreamshift: ¿dejar que un agente use ${sites}?`,
    change: 'Dreamshift: ¿cambiar tu 1Password?',
  },
  fr: {
    login: (sites) => `Dreamshift\u00a0: vous connecter à ${sites}\u202f?`,
    pay: (sites, amount) => `Dreamshift\u00a0: payer ${amount ? `${amount} ` : ''}sur ${sites}\u202f?`,
    onceApp: 'Un paiement, Dreamshift clique sur Payer',
    onceAgent: 'Un paiement, l’agent clique sur Payer',
    key: (sites) => `Dreamshift\u00a0: autoriser un agent à utiliser ${sites}\u202f?`,
    change: 'Dreamshift\u00a0: modifier votre 1Password\u202f?',
  },
  ja: {
    login: (sites) => `Dreamshift：${sites}にサインインしますか？`,
    pay: (sites, amount) => `Dreamshift：${sites}で${amount ? `${amount}を` : ''}支払いますか？`,
    onceApp: '支払いは1回のみ、Dreamshiftが支払いボタンを押します',
    onceAgent: '支払いは1回のみ、エージェントが支払いボタンを押します',
    key: (sites) => `Dreamshift：エージェントに${sites}の使用を許可しますか？`,
    change: 'Dreamshift：1Passwordを変更しますか？',
  },
};

type Line = { title: string; info: string };
const join = (parts: (string | undefined | false)[]) => parts.filter((p): p is string => !!p && !!p.trim()).join(' · ');

/** A login: "sign you in to salesforce.com" + "Inbound Manager · 2 h · Work · 1Password". */
export function loginLine(o: { sites: string[]; items: { title: string; host: string }[]; taskTitle: string; minutes: number; source: string }, l: Lang = macLang()): Line {
  const sites = o.sites.join(', ');
  const extra = o.items.filter((i) => !repeatsSite(i.title, [...o.sites, i.host])).map((i) => i.title);
  return {
    title: SHEET[l].login(sites),
    info: [extra.join(', '), join([o.taskTitle, duration(o.minutes), o.source])].filter(Boolean).join('\n'),
  };
}

/** A card: "pay €89.90 on bahn.de" + "Visa •••• 4242 · Book the train · One payment". */
export function cardLine(o: { sites: string[]; amount?: string; card: string; taskTitle: string; submit?: boolean; source: string }, l: Lang = macLang()): Line {
  return {
    title: SHEET[l].pay(o.sites.join(', '), o.amount),
    info: (o.submit ? SHEET[l].onceApp : SHEET[l].onceAgent) + '\n' + join([o.card, o.taskTitle, o.source]),
  };
}

/** A connector's key: "let an agent use google-work" + "Find the booking · 30 min · Private". */
export function secretLine(o: { sites: string[]; taskTitle: string; minutes: number; source: string }, l: Lang = macLang()): Line {
  return { title: SHEET[l].key(o.sites.join(', ')), info: join([o.taskTitle, duration(o.minutes), o.source]) };
}

/** A 1Password change: its lines are what is approved, so they all stay. */
export function changeLine(o: { lines: string[]; taskTitle: string }, l: Lang = macLang()): Line {
  return { title: SHEET[l].change, info: [o.lines.join('\n'), o.taskTitle].filter(Boolean).join('\n') };
}
