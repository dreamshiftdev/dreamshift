// The rules for what the hourly scan found (securitytriage.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Finding, Scan, Updates } from './securityguard.ts';
import { type Accepted, type TriageContext, compareDeb, findingKey, portKey, portsToAsk, triage } from './securitytriage.ts';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const host = (o: Partial<Finding> = {}): Finding => ({
  id: 'a', kind: 'host', target: 'usr/bin/thing', pkg: 'golang.org/x/net', installed: '1', fixed: ['2'], severity: 'HIGH', cves: ['CVE-1'], cveCount: 1, kev: [], exposed: true, why: '', level: 'act', ...o,
});
const updates = (o: Partial<Updates> = {}): Updates => ({ at: NOW, on: true, days: 3, now: [], waiting: [], ...o });
const ctx = (o: Partial<TriageContext> = {}): TriageContext => ({ now: NOW, updates: updates(), accepted: [], since: {}, ...o });
const accept = (f: Finding, o: Partial<Accepted> = {}): Accepted => ({ key: findingKey(f), at: NOW, until: NOW + DAY, severity: f.severity, exposed: f.exposed, kev: f.kev, ...(f.owners ? { owners: f.owners } : {}), ...o });
const kind = (f: Finding, c = ctx()) => {
  const v = triage(f, c);
  return v.kind === 'quiet' ? v.quiet.why : v.kind;
};

test('an exploited flaw the internet reaches is an emergency, accepted or not', () => {
  const f = host({ kev: ['CVE-1'] });
  assert.equal(kind(f), 'emergency');
  assert.equal(kind(f, ctx({ accepted: [accept(f)] })), 'emergency');
  assert.equal(kind({ ...f, exposed: false }), 'ask');
});

test('accepted stays quiet over versions and tags until it gets worse or runs out', () => {
  const f = host({ kind: 'image', image: 'reg.example.com:5000/db:1.8.1', target: 'reg.example.com:5000/db:1.8.1 (debian 12.14)', exposed: false });
  const accepted = [accept(f)];
  assert.equal(kind({ ...f, image: 'reg.example.com:5000/db:1.8.2', target: 'reg.example.com:5000/db:1.8.2 (debian 12.15)', installed: '3' }, ctx({ accepted })), 'accepted');
  for (const worse of [{ exposed: true }, { severity: 'CRITICAL' }, { kev: ['CVE-9'] }]) assert.equal(kind({ ...f, ...worse }, ctx({ accepted })), 'ask', JSON.stringify(worse));
  assert.equal(kind(f, ctx({ accepted, now: NOW + 2 * DAY })), 'ask');
});

test('a fix on its way is quiet, and asks once it is a week overdue', () => {
  const f = host({ system: 'thing' });
  const since = { [findingKey(f)]: NOW - 20 * DAY };
  const row = { pkg: 'thing', from: '1', to: '2' };
  assert.deepEqual(triage(f, ctx({ since, updates: updates({ waiting: [{ ...row, until: NOW + DAY }] }) })), { kind: 'quiet', quiet: { why: 'update', at: NOW + DAY } });
  const fixSince = (days: number) => ({ [findingKey(f)]: NOW - days * DAY });
  assert.equal(kind(f, ctx({ since, fixSince: fixSince(4), updates: updates({ now: [row] }) })), 'update');
  assert.equal(kind(f, ctx({ since, fixSince: fixSince(11), updates: updates({ now: [row] }) })), 'ask');
  assert.equal(kind(f, ctx({ since, fixSince: fixSince(11), updates: updates({ waiting: [{ ...row, until: NOW + DAY }] }) })), 'ask', 'a newer version again does not start the week again');
  const kernel = host({ kind: 'kernel', severity: 'CRITICAL', exposed: false });
  assert.equal(kind(kernel), 'reboot');
  assert.equal(kind(kernel, ctx({ since: { kernel: NOW - 8 * DAY } })), 'ask');
  assert.equal(kind({ ...kernel, fixed: [] }), 'ask', 'no reboot fixes it');
});

test('without a newer version only HIGH is quiet, and only when someone else delivers it', () => {
  assert.equal(kind(host({ system: 'thing' })), 'no-version');
  assert.equal(kind(host({ dreamshift: true })), 'no-version');
  assert.equal(kind(host({ dreamshift: true, severity: 'CRITICAL' })), 'ask');
  assert.equal(kind(host({ system: 'thing', kev: ['CVE-1'], exposed: false })), 'ask');
  assert.equal(kind(host()), 'ask', 'a program the person installed');
  assert.equal(kind(host({ system: 'thing' }), ctx({ updates: null })), 'ask', 'nobody knows whether there is a fix');
});

test('ports: Dreamshift\'s own and accepted ones are quiet, another program on an accepted port is not', () => {
  const web = { proto: 'tcp', port: 8080, exposure: 'open', what: 'nginx' };
  const ports = [{ proto: 'tcp', port: 8444, exposure: 'open', what: 'node', own: true }, web, { ...web, port: 5432, exposure: 'private' }];
  const scan = { ports } as Scan;
  assert.deepEqual(portsToAsk(scan, [], NOW), [web]);
  const accepted = [{ key: portKey(web), at: NOW, until: NOW + DAY }];
  assert.deepEqual(portsToAsk(scan, accepted, NOW), []);
  assert.equal(portsToAsk({ ports: [{ ...web, what: 'python3' }] } as Scan, accepted, NOW).length, 1);
});

test('an update that does not reach the fixed version is no fix, and a held package or stale lists hide nothing', () => {
  const f = host({ target: 'host (ubuntu 24.04)', pkg: 'docker-ce', system: 'docker-ce', fixed: ['5:1.2.5-1'], severity: 'CRITICAL' });
  const to = (v: string) => ctx({ updates: updates({ waiting: [{ pkg: 'docker-ce', from: '5:1.2.3-1', to: v, until: NOW + DAY }] }) });
  assert.equal(kind(f, to('5:1.2.4-1')), 'ask');
  assert.equal(kind(f, to('5:1.2.5-1')), 'update');
  assert.equal(kind({ ...f, held: true }, to('5:1.2.5-1')), 'ask');
  const high = { ...f, severity: 'HIGH' };
  assert.equal(kind(high), 'no-version');
  assert.equal(kind(high, ctx({ since: { [findingKey(high)]: NOW - 8 * DAY } })), 'ask', 'a fix exists, apt never offers it');
  assert.equal(kind({ ...high, held: true }), 'ask');
  assert.equal(kind(high, ctx({ aptStale: true })), 'ask');
});

test('Debian versions compare as dpkg does', () => {
  for (const [a, b] of [['1.2.4', '1.2.10'], ['1.0~rc1', '1.0'], ['9.9', '1:0.1'], ['1.0-1', '1.0-1ubuntu0.1'], ['2.0a', '2.0+b'], ['1.0-9', '1.1-1']]) {
    assert.ok(compareDeb(a!, b!) < 0, `${a} < ${b}`);
    assert.ok(compareDeb(b!, a!) > 0, `${b} > ${a}`);
  }
  assert.equal(compareDeb('0:1.0-0', '1.0'), 0);
});

test('accepting one copy, or one person\'s image, does not cover another', () => {
  const a = host({ target: 'Node.js', pkg: 'tar', place: 'aaaa' });
  assert.equal(kind({ ...a, place: 'bbbb' }, ctx({ accepted: [accept(a)] })), 'ask');
  const mine = host({ kind: 'image', image: 'app:latest', target: 'app:latest', owners: ['td-alice'] });
  assert.equal(kind(mine, ctx({ accepted: [accept(mine)] })), 'accepted');
  assert.equal(kind({ ...mine, owners: ['td-bob'] }, ctx({ accepted: [accept(mine)] })), 'ask');
});

test('a container\'s public port asks whatever the firewall says, and accepting it covers only that container', () => {
  const ports = [{ proto: 'tcp', port: 5432, exposure: 'blocked', what: 'docker-proxy' }];
  const db = { owner: 'root', name: 'db', image: 'postgres:16', published: [{ proto: 'tcp', port: 5432 }] };
  const [asked, ...rest] = portsToAsk({ ports, containers: [db] }, [], NOW);
  assert.equal(asked?.what, 'root/db (postgres)');
  assert.equal(rest.length, 0);
  const accepted = [{ key: portKey(asked!), at: NOW, until: NOW + DAY }];
  assert.equal(portsToAsk({ ports, containers: [{ ...db, image: 'postgres:17' }] }, accepted, NOW).length, 0);
  assert.equal(portsToAsk({ ports, containers: [{ ...db, name: 'other' }] }, accepted, NOW).length, 1);
  const range = { ...db, published: [{ proto: 'udp', port: 10100, to: 10199 }] };
  const held = [10100, 10150, 10200].map((port) => ({ proto: 'udp', port, exposure: 'open', what: 'rootlesskit' }));
  assert.deepEqual(portsToAsk({ ports: held, containers: [range] }, [], NOW).map((p) => [p.port, p.to]), [[10200, undefined], [10100, 10199]], 'a range is one question');
  const nginx = { proto: 'tcp', port: 5432, exposure: 'open', what: 'nginx' };
  assert.deepEqual(portsToAsk({ ports: [nginx], containers: [db] }, [], NOW).map((p) => p.what), ['nginx', 'root/db (postgres)'], 'another program on the same port is its own question');
});
