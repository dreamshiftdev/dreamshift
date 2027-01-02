// Which page an ACP agent's own sign-in command asks the person to open (Kiro, Cursor, Grok Build, …), so the add-provider
// wizard and the AI providers page open it by themselves on a server, whose agents have no browser of their own. Only these pages open by
// themselves: an agent's output also names its terms, its docs and addresses the person typed. Every other link stays
// the terminal's "Open sign-in page" button. Read from the real CLIs of deploy/acp-agents.json (2027-01-02).
// goose is missing on purpose: its pages return to localhost, which a server's sign-in never gets.
// Tests: agentsignin.test.ts.
import { signInFrom, type SignIn } from './termlinks.ts';
import { reserveLoginTab } from './tourSignIn.ts';

type AgentSignIn = {
  /** The sign-in page, by host and path. */
  page: (u: URL) => boolean;
  /** The command prints its link at once, without a question: the tab is reserved in the click that starts it. The
   *  others ask first (which login, which account), and a blank tab would hide the question. */
  direct?: true;
  /** The command is the agent's own chat and stays open after the sign-in: only a fresh check notices it. */
  stays?: true;
};

const at = (host: string, path: string) => (u: URL) => u.hostname === host && u.pathname.startsWith(path);

const AGENTS: Record<string, AgentSignIn> = {
  'grok-build': { page: at('accounts.x.ai', '/oauth2/'), direct: true },
  cursor: { page: at('cursor.com', '/loginDeepControl'), direct: true },
  devin: { page: at('app.devin.ai', '/auth/cli/'), direct: true },
  // Builder ID and a company login (awsapps.com), Google and GitHub (app.kiro.dev). Always with its code: the company's
  // start URL the person types shows in the output too.
  kiro: { page: (u) => /[?&]user_code=/.test(u.href) && (u.hostname.endsWith('.awsapps.com') || at('app.kiro.dev', '/account/device')(u)) },
  opencode: { page: at('opencode.ai', '/console/device') },
  'github-copilot-cli': { page: at('github.com', '/login/device'), stays: true },
  gemini: { page: at('accounts.google.com', '/o/oauth2/'), stays: true },
  // Drawn in a box that may cut the link on a narrow screen: only with its whole code.
  'qwen-code': { page: (u) => at('chat.qwen.ai', '/authorize')(u) && /^[\w]{4}-[\w]{4}$/.test(u.searchParams.get('user_code') ?? ''), stays: true },
};

export const opensAtOnce = (agent: string | undefined): boolean => !!agent && !!AGENTS[agent]?.direct;
export const staysOpen = (agent: string | undefined): boolean => !!agent && !!AGENTS[agent]?.stays;

/** The agent's sign-in page in its terminal output, once the line with it is complete; null for any other link. */
export function agentSignIn(agent: string | undefined, output: string): SignIn | null {
  const spec = agent ? AGENTS[agent] : undefined;
  if (!spec) return null;
  // Output arrives in pieces: a link that still grows is not opened.
  const end = Math.max(output.lastIndexOf('\n'), output.lastIndexOf('\r'));
  if (end < 0) return null;
  return signInFrom(output.slice(0, end + 1), (link) => {
    try {
      const u = new URL(link);
      return u.protocol === 'https:' && !u.username && !u.password && !u.port && spec.page(u);
    } catch {
      return false;
    }
  });
}

/** The page one sign-in terminal opens by itself: `see` gets the terminal's output, `close` ends it (a tab that is still
 *  blank goes too). */
export type SignInPage = { see: (output: string) => void; close: () => void };

/** Call it in the click that starts an agent's sign-in on a server. It opens the page once: in a tab reserved here when
 *  the agent prints its link at once; after a question of the agent the key typed there allows a new tab, and a browser
 *  that refuses it leaves the terminal's button. */
export function signInPage(agent: string | undefined): SignInPage {
  const tab = opensAtOnce(agent) ? reserveLoginTab() : null;
  let over = false;
  return {
    see(output) {
      const page = over ? null : agentSignIn(agent, output);
      if (!page) return;
      over = true;
      if (tab && !tab.closed) tab.location.href = page.url;
      else if (!tab) window.open(page.url, '_blank', 'noopener');
    },
    close() {
      if (!over) tab?.close();
      over = true;
    },
  };
}

/** What a sign-in terminal outside the wizard gets for an agent on a server: its page, and for one whose command stays
 *  open the provider to ask for (`watch`), so the terminal closes once it is signed in. Signed in already: no watch. */
export function agentTerm(p: { id: string; kind: string; agent?: string; ready: boolean }, server: boolean): { page?: SignInPage; watch?: string } {
  if (p.kind !== 'acp' || !server) return {};
  return { page: signInPage(p.agent), ...(staysOpen(p.agent) && !p.ready ? { watch: p.id } : {}) };
}
