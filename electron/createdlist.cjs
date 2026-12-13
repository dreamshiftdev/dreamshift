// "Create my server": the servers this app created and this computer has not joined yet (created-servers.json in the
// app's user data, mode 600). A server costs money until it is deleted, so it is listed here as soon as the provider
// gives its id (createflow.cjs onMade) and leaves the list only when this computer joined it (main.cjs, the join that
// copies it into server.json) or the person says they deleted it. setup.json is not enough: Esc on the watch page, a
// watcher that ends (tampered, gone, expired) or a crash forget it. main.cjs shows a notice at start and a menu item
// per entry. Never a token in here: provider, id, name, console address, when, and Hostinger's script id (it holds the
// setup token until it is deleted). Tested in createdlist.test.cjs.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { t: L, getLang } = require('./i18n.cjs');

const FIELDS = ['provider', 'id', 'name', 'consoleUrl', 'at', 'ip', 'scriptId', 'scriptDropped'];

function clean(e) {
  if (!e || typeof e !== 'object' || typeof e.provider !== 'string' || !e.provider || e.id == null || String(e.id) === '') return null;
  const out = {};
  for (const k of FIELDS) if (e[k] !== undefined && e[k] !== null && e[k] !== '') out[k] = k === 'id' || k === 'scriptId' ? String(e[k]) : e[k];
  if (out.consoleUrl && !/^https:\/\//.test(String(out.consoleUrl))) delete out.consoleUrl;
  return out;
}

const same = (a, b) => a.provider === b.provider && String(a.id) === String(b.id);

/** The list in `file`: read() → entries, add(entry), update(provider, id, patch), remove(provider, id). */
function createdList(file) {
  function read() {
    try {
      const list = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(list) ? list.map(clean).filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  function write(list) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!list.length) return void fs.rmSync(file, { force: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  return {
    read,
    add(entry) {
      const e = clean(entry);
      if (!e) return;
      const list = read();
      const i = list.findIndex((x) => same(x, e));
      if (i >= 0) list[i] = { ...list[i], ...e, at: list[i].at || e.at };
      else list.push(e);
      write(list);
    },
    update(provider, id, patch) {
      const list = read();
      const i = list.findIndex((x) => same(x, { provider, id }));
      if (i < 0) return;
      list[i] = clean({ ...list[i], ...patch, provider, id }) || list[i];
      write(list);
    },
    remove(provider, id) {
      const list = read();
      const rest = list.filter((x) => !same(x, { provider, id }));
      if (rest.length !== list.length) write(rest);
    },
  };
}

/** In memory (tests, and a flow without a file). */
function memoryList() {
  let list = [];
  return {
    read: () => list.map((e) => ({ ...e })),
    add(entry) {
      const e = clean(entry);
      if (!e) return;
      const i = list.findIndex((x) => same(x, e));
      if (i >= 0) list[i] = { ...list[i], ...e, at: list[i].at || e.at };
      else list.push(e);
    },
    update(provider, id, patch) {
      const i = list.findIndex((x) => same(x, { provider, id }));
      if (i >= 0) list[i] = clean({ ...list[i], ...patch, provider, id }) || list[i];
    },
    remove(provider, id) {
      list = list.filter((x) => !same(x, { provider, id }));
    },
  };
}

/** Desktop notification when a setup's server finishes installing while the window is in the background. */
function readyNoticeText(trusted) {
  return {
    title: L('Your Taskdesk server is ready'),
    body: trusted ? L('Taskdesk asks once, then connects to it.') : L('Open Taskdesk to connect to it.'),
  };
}

/** Detail line in the join confirmation dialog naming what created or reported the server. */
function joinExpectText({ made, srv }) {
  const reported = [srv?.ip, srv?.meshHost].filter(Boolean).join(' · ');
  if (!made) return L('Your setup reported this server: {reported}.', { reported });
  return L('You created this server at {provider}{ip}, and it reported {reported}.', {
    provider: made.providerName,
    ip: made.ip ? ` (${made.ip})` : '',
    reported,
  });
}

/** Dialogs shown when a server this app created has not been connected to this computer yet. */
function createdServerDialogText(e, name) {
  const server = e.name || e.id;
  const when = new Date(e.at || Date.now()).toLocaleString(getLang() === 'de' ? 'de-DE' : undefined);
  const script =
    e.scriptId && !e.scriptDropped
      ? ` ${L('Its setup script “Taskdesk setup …” (it holds a setup token) may still be in your Hostinger account: delete it under VPS › Settings › Post-install scripts.')}`
      : '';
  return {
    buttons: [L('Open {name}', { name }), L('I deleted it'), L('Cancel')],
    message: L('A server Taskdesk created at {name} is not connected yet: {server}', { name, server }),
    detail: L('Created {when}, id {id}. {name} bills it until you delete it. Connect to it from File › Set Up a New Server…, or delete it in {name}’s console.{script}', {
      when,
      id: e.id,
      name,
      script,
    }),
    confirm: {
      buttons: [L('Yes, it is deleted'), L('Cancel')],
      message: L('Forget the server {server} at {name}?', { server, name }),
      detail: L('Only when you deleted it in the console: Taskdesk then stops reminding you of it.'),
    },
  };
}

/** Startup dialog when a previous Create my server flow did not finish cleanly. */
function unfinishedCreateDialogText(name) {
  return {
    buttons: [L('Open Create my server'), L('Later')],
    message: L('A server creation at {name} did not finish', { name }),
    detail: L('It may have made a server that {name} bills. Create my server checks for it first with a {name} token and never makes a second one; or check {name}’s console.', { name }),
  };
}

const notJoinedMenuLabel = (name, server) => L('Server at {name} Not Joined ({server})…', { name, server });
const unfinishedMenuLabel = (name) => L('Unfinished Server Creation at {name}…', { name });
const deleteMenuLabel = (name) => L('Delete This Server at {name}…', { name });

/** Dialog shown from File › Delete This Server at <provider>… */
function deleteServerDialogText(c, name) {
  return {
    buttons: [L('Open {name}', { name }), L('Cancel')],
    message: L('Delete this server at {name}?', { name }),
    detail: L('Taskdesk does not delete it for you. This opens the server “{server}” in {name}’s console, where you delete it. Everything on it (tasks, files, sign-ins) goes with it, and {name} stops billing it.', {
      server: c.name || c.id,
      name,
    }),
  };
}

module.exports = {
  createdList,
  memoryList,
  readyNoticeText,
  joinExpectText,
  createdServerDialogText,
  unfinishedCreateDialogText,
  notJoinedMenuLabel,
  unfinishedMenuLabel,
  deleteMenuLabel,
  deleteServerDialogText,
};
