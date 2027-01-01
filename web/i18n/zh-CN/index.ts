// Every area's Simplified Chinese dictionary, merged in web/i18n/zh-CN.ts. One file per area keeps parallel work apart.
import { ZH_CN_APP } from './app.ts';
import { ZH_CN_CHAT } from './chat.ts';
import { ZH_CN_TOOLS } from './tools.ts';
import { ZH_CN_TODOS } from './todos.ts';
import { ZH_CN_ONBOARDING } from './onboarding.ts';
import { ZH_CN_LOGINS } from './logins.ts';
import { ZH_CN_MESSENGERS } from './messengers.ts';
import { ZH_CN_PAGES } from './pages.ts';
import { ZH_CN_SETTINGS } from './settings.ts';
import { ZH_CN_UNDO } from './undo.ts';
import { ZH_CN_SERVER } from './server.ts';
import { ZH_CN_LOAD } from './load.ts';
import { ZH_CN_SLACK } from './slack.ts';
import { ZH_CN_VOICE } from './voice.ts';
import { ZH_CN_INBOXSPLIT } from './inboxsplit.ts';
import { ZH_CN_SNIPPETS } from './snippets.ts';
import { ZH_CN_SENDTIME } from './sendtime.ts';
import { ZH_CN_INBOXCAL } from './inboxcal.ts';
import { ZH_CN_PEOPLE } from './people.ts';
import { ZH_CN_SECRETS } from './secrets.ts';
import { ZH_CN_SERVERS } from './servers.ts';
import { ZH_CN_KEYBINDINGS } from './keybindings.ts';
import { ZH_CN_SEARCH } from './search.ts';
import { ZH_CN_BOTS } from './bots.ts';
import { ZH_CN_DEMO } from './demo.ts';

export const PARTS: Record<string, Record<string, string>> = {
  app: ZH_CN_APP,
  chat: ZH_CN_CHAT,
  tools: ZH_CN_TOOLS,
  todos: ZH_CN_TODOS,
  onboarding: ZH_CN_ONBOARDING,
  logins: ZH_CN_LOGINS,
  messengers: ZH_CN_MESSENGERS,
  pages: ZH_CN_PAGES,
  settings: ZH_CN_SETTINGS,
  undo: ZH_CN_UNDO,
  server: ZH_CN_SERVER,
  load: ZH_CN_LOAD,
  slack: ZH_CN_SLACK,
  voice: ZH_CN_VOICE,
  inboxsplit: ZH_CN_INBOXSPLIT,
  snippets: ZH_CN_SNIPPETS,
  sendtime: ZH_CN_SENDTIME,
  inboxcal: ZH_CN_INBOXCAL,
  people: ZH_CN_PEOPLE,
  secrets: ZH_CN_SECRETS,
  servers: ZH_CN_SERVERS,
  keybindings: ZH_CN_KEYBINDINGS,
  search: ZH_CN_SEARCH,
  bots: ZH_CN_BOTS,
  demo: ZH_CN_DEMO,
};
