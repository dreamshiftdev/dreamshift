// Every area's Turkish dictionary, merged in web/i18n/tr.ts. One file per area keeps parallel work apart.
import { TR_APP } from './app.ts';
import { TR_CHAT } from './chat.ts';
import { TR_TOOLS } from './tools.ts';
import { TR_TODOS } from './todos.ts';
import { TR_ONBOARDING } from './onboarding.ts';
import { TR_LOGINS } from './logins.ts';
import { TR_MESSENGERS } from './messengers.ts';
import { TR_PAGES } from './pages.ts';
import { TR_SETTINGS } from './settings.ts';
import { TR_UNDO } from './undo.ts';
import { TR_SERVER } from './server.ts';
import { TR_LOAD } from './load.ts';
import { TR_SLACK } from './slack.ts';
import { TR_VOICE } from './voice.ts';
import { TR_INBOXSPLIT } from './inboxsplit.ts';
import { TR_SNIPPETS } from './snippets.ts';
import { TR_SENDTIME } from './sendtime.ts';
import { TR_INBOXCAL } from './inboxcal.ts';
import { TR_PEOPLE } from './people.ts';
import { TR_SECRETS } from './secrets.ts';
import { TR_SERVERS } from './servers.ts';
import { TR_KEYBINDINGS } from './keybindings.ts';
import { TR_SEARCH } from './search.ts';
import { TR_BOTS } from './bots.ts';
import { TR_DEMO } from './demo.ts';

export const PARTS: Record<string, Record<string, string>> = {
  app: TR_APP,
  chat: TR_CHAT,
  tools: TR_TOOLS,
  todos: TR_TODOS,
  onboarding: TR_ONBOARDING,
  logins: TR_LOGINS,
  messengers: TR_MESSENGERS,
  pages: TR_PAGES,
  settings: TR_SETTINGS,
  undo: TR_UNDO,
  server: TR_SERVER,
  load: TR_LOAD,
  slack: TR_SLACK,
  voice: TR_VOICE,
  inboxsplit: TR_INBOXSPLIT,
  snippets: TR_SNIPPETS,
  sendtime: TR_SENDTIME,
  inboxcal: TR_INBOXCAL,
  people: TR_PEOPLE,
  secrets: TR_SECRETS,
  servers: TR_SERVERS,
  keybindings: TR_KEYBINDINGS,
  search: TR_SEARCH,
  bots: TR_BOTS,
  demo: TR_DEMO,
};
