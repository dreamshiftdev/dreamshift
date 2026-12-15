// Sites that lock a personal account when it signs in from the server browser (issue #3435): a new browser profile on
// a datacenter IP looks like a hijack to them, and the account is locked until the person unlocks it from a device the
// site already trusts. login_fill (loginflow.ts) does not fill these in the server browser before the person saw a
// warning card in the task and chose "Sign in anyway" (their own click, never an agent's: answerProposal in
// routes/tasks.ts). That choice holds for that site in that task. The person's own Chrome (browser_mac) is not asked.
import { addEvent, getEvents } from './store.ts';

/** Registrable domain (siteOf) → who runs it, for the card's text. */
export const RISKY_SITES: Record<string, string> = {
  'facebook.com': 'Meta', // also business.facebook.com (Meta Business Suite)
  'instagram.com': 'Meta',
  'meta.com': 'Meta',
  'threads.net': 'Meta',
  'threads.com': 'Meta',
  'messenger.com': 'Meta',
  'linkedin.com': 'LinkedIn',
  'tiktok.com': 'TikTok',
  'x.com': 'X',
  'twitter.com': 'X',
  'amazon.com': 'Amazon',
  'amazon.de': 'Amazon',
  'paypal.com': 'PayPal',
};

export const riskyOf = (site: string): string | null => RISKY_SITES[site.toLowerCase()] ?? null;

type RiskyCard = { kind: string; proposal?: { kind: string; site?: string; ok?: boolean }; answered?: boolean; closed?: string };
const isRisky = (e: RiskyCard, site: string) => e.kind === 'ask' && e.proposal?.kind === 'risky-login' && e.proposal.site === site;

/** The person chose "Sign in anyway" for this site in this task. */
export function riskyAllowed(taskId: string, site: string): boolean {
  return getEvents(taskId).some((e) => isRisky(e as RiskyCard, site) && (e as RiskyCard).proposal?.ok === true);
}

/** Puts the warning card up (once while it is open) and returns what the agent reads. */
export function proposeRiskyLogin(taskId: string, site: string, host: string, name: string): string {
  const owner = riskyOf(site) ?? site;
  const open = getEvents(taskId).some((e) => isRisky(e as RiskyCard, site) && !(e as RiskyCard).answered && !(e as RiskyCard).closed);
  if (!open) {
    addEvent(taskId, {
      kind: 'ask',
      question: `Sign in to ${host} from the server browser anyway? ${owner} may lock the account.`,
      context: `${owner} often treats a sign-in from a server (a datacenter address, a new browser) as a hijack and locks a personal account at once. Unlocking it then needs a device ${owner} already knows. Safer: sign in on your own computer, or use ${owner}'s API where it has one.`,
      options: [
        { label: 'Sign in anyway', reply: 'risky-yes' },
        { label: 'Not from the server', reply: 'risky-no' },
      ],
      links: [],
      commands: [],
      proposal: { kind: 'risky-login', site, host },
    });
  }
  return `Not filled: ${owner} often locks an account that signs in from a server browser. Taskdesk put a warning card up for ${name}${open ? ' (it is still open)' : ''}; only ${name} can choose to sign in anyway. Do not sign in to ${host} another way. End your turn with one short line; Taskdesk tells you the choice.`;
}
