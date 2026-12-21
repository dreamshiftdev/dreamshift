import { AR_APP } from './app.ts';
import { AR_BOTS } from './bots.ts';
import { AR_CHAT } from './chat.ts';
import { AR_DEMO } from './demo.ts';
import { AR_INBOXCAL } from './inboxcal.ts';
import { AR_INBOXSPLIT } from './inboxsplit.ts';
import { AR_KEYBINDINGS } from './keybindings.ts';
import { AR_LOAD } from './load.ts';
import { AR_LOGINS } from './logins.ts';
import { AR_MESSENGERS } from './messengers.ts';
import { AR_PAGES } from './pages.ts';
import { AR_ONBOARDING } from './onboarding.ts';
import { AR_PEOPLE } from './people.ts';
import { AR_SEARCH } from './search.ts';
import { AR_SECRETS } from './secrets.ts';
import { AR_SENDTIME } from './sendtime.ts';
import { AR_SERVER } from './server.ts';
import { AR_SERVERS } from './servers.ts';
import { AR_SETTINGS } from './settings.ts';
import { AR_SLACK } from './slack.ts';
import { AR_SNIPPETS } from './snippets.ts';
import { AR_TODOS } from './todos.ts';
import { AR_TOOLS } from './tools.ts';
import { AR_UNDO } from './undo.ts';
import { AR_VOICE } from './voice.ts';

export const PARTS: Record<string, Record<string, string>> = {
  app: AR_APP,
  bots: AR_BOTS,
  chat: AR_CHAT,
  demo: AR_DEMO,
  inboxcal: AR_INBOXCAL,
  inboxsplit: AR_INBOXSPLIT,
  keybindings: AR_KEYBINDINGS,
  load: AR_LOAD,
  logins: AR_LOGINS,
  messengers: AR_MESSENGERS,
  pages: AR_PAGES,
  onboarding: AR_ONBOARDING,
  people: AR_PEOPLE,
  search: AR_SEARCH,
  secrets: AR_SECRETS,
  sendtime: AR_SENDTIME,
  server: AR_SERVER,
  servers: AR_SERVERS,
  settings: AR_SETTINGS,
  slack: AR_SLACK,
  snippets: AR_SNIPPETS,
  todos: AR_TODOS,
  tools: AR_TOOLS,
  undo: AR_UNDO,
  voice: AR_VOICE,
};
