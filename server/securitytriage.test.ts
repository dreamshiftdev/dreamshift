// The rules for what the hourly scan found (securitytriage.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Finding, Scan, Updates } from './securityguard.ts';
import { type Accepted, type TriageContext, findingKey, portKey, portsToAsk, triage } from './securitytriage.ts';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const host = (o: Partial<Finding> = {}): Finding => ({
  id: 'a', kind: 'host', target: 'usr/bin/thing', pkg: 'golang.org/x/net', installed: '1', fixed: ['2'], severity: 'HIGH', cves: ['CVE-1'], cveCount: 1, kev: [], exposed: true, why: '', level: 'act', ...o,
});
const updates = (o: Partial<Updates> = {}): Updates => ({ at: NOW, on: true, days: 3, now: [], waiting: [], ...o });
const ctx = (o: Partial<TriageContext> = {}): TriageContext => ({ now: NOW, updates: updates(), accepted: [], since: {}, ...o });
const accept = (f: Finding, o: Partial<Accepted> = {}): Accepted => ({ key: findingKey(f), at: NOW, until: NOW + DAY, severity: f.severity, exposed: f.exposed, kev: f.kev, ...o });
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
  assert.equal(kind(f, ctx({ since, updates: updates({ now: [{ ...row, since: NOW - 4 * DAY }] }) })), 'update');
  assert.equal(kind(f, ctx({ since, updates: updates({ now: [{ ...row, since: NOW - 11 * DAY }] }) })), 'ask');
  const kernel = host({ kind: 'kernel', severity: 'CRITICAL', exposed: false });
  assert.equal(kind(kernel), 'reboot');
  assert.equal(kind(kernel, ctx({ since: { kernel: NOW - 8 * DAY } })), 'ask');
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
