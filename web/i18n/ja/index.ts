// Every area's Japanese dictionary, merged in web/i18n/ja.ts. One file per area keeps parallel work apart.
import { JA_APP } from './app.ts';
import { JA_CHAT } from './chat.ts';
import { JA_TOOLS } from './tools.ts';
import { JA_TODOS } from './todos.ts';
import { JA_ONBOARDING } from './onboarding.ts';
import { JA_LOGINS } from './logins.ts';
import { JA_MESSENGERS } from './messengers.ts';
import { JA_PAGES } from './pages.ts';
import { JA_SETTINGS } from './settings.ts';
import { JA_UNDO } from './undo.ts';
import { JA_SERVER } from './server.ts';
import { JA_LOAD } from './load.ts';
import { JA_SLACK } from './slack.ts';
import { JA_VOICE } from './voice.ts';
import { JA_INBOXSPLIT } from './inboxsplit.ts';
import { JA_SNIPPETS } from './snippets.ts';
import { JA_SENDTIME } from './sendtime.ts';
import { JA_INBOXCAL } from './inboxcal.ts';
import { JA_PEOPLE } from './people.ts';
import { JA_SECRETS } from './secrets.ts';
import { JA_SERVERS } from './servers.ts';
import { JA_KEYBINDINGS } from './keybindings.ts';
import { JA_SEARCH } from './search.ts';
import { JA_BOTS } from './bots.ts';
import { JA_DEMO } from './demo.ts';

export const PARTS: Record<string, Record<string, string>> = {
  app: JA_APP,
  chat: JA_CHAT,
  tools: JA_TOOLS,
  todos: JA_TODOS,
  onboarding: JA_ONBOARDING,
  logins: JA_LOGINS,
  messengers: JA_MESSENGERS,
  pages: JA_PAGES,
  settings: JA_SETTINGS,
  undo: JA_UNDO,
  server: JA_SERVER,
  load: JA_LOAD,
  slack: JA_SLACK,
  voice: JA_VOICE,
  inboxsplit: JA_INBOXSPLIT,
  snippets: JA_SNIPPETS,
  sendtime: JA_SENDTIME,
  inboxcal: JA_INBOXCAL,
  people: JA_PEOPLE,
  secrets: JA_SECRETS,
  servers: JA_SERVERS,
  keybindings: JA_KEYBINDINGS,
  search: JA_SEARCH,
  bots: JA_BOTS,
  demo: JA_DEMO,
};
