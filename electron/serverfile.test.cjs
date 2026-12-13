// The desktop app's saved servers (server.json): a file that does not read is kept aside, and the next write does not
// save only the new server over it. A missing file is a first start.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { write, savedServers } = require('./server.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-app-serverfile-'));
const file = path.join(dir, 'server.json');
const broken = () => fs.readdirSync(dir).filter((f) => f.startsWith('server.json.broken-'));
const hosts = () => savedServers(file).list.map((s) => s.host);
test.beforeEach(() => {
  fs.rmSync(file, { force: true });
  for (const f of broken()) fs.rmSync(path.join(dir, f));
});
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const quiet = (fn) => {
  const orig = console.error;
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.error = orig;
  }
};

test('a readable server.json keeps every saved server', () => {
  write(file, 'https://a.example.com');
  write(file, 'https://b.example.com');
  assert.deepEqual(hosts().sort(), ['a.example.com', 'b.example.com']);
  assert.deepEqual(broken(), []);
});

test('a server.json that does not read is kept; the next join does not write over it', () => {
  write(file, 'https://a.example.com');
  write(file, 'https://b.example.com');
  const cut = fs.readFileSync(file, 'utf8').slice(0, 30);
  fs.writeFileSync(file, cut);
  quiet(() => write(file, 'https://c.example.com'));
  assert.equal(broken().length, 1, 'the damaged file is kept beside the new one');
  assert.equal(fs.readFileSync(path.join(dir, broken()[0]), 'utf8'), cut);
  assert.deepEqual(hosts(), ['c.example.com']);
});

test('a server.json that holds no object is kept too', () => {
  fs.writeFileSync(file, 'null');
  quiet(() => write(file, 'https://c.example.com'));
  assert.equal(broken().length, 1);
  assert.deepEqual(hosts(), ['c.example.com']);
});

test('no server.json is a first start: nothing is kept aside', () => {
  write(file, 'https://a.example.com');
  assert.deepEqual(broken(), []);
});
