// Server Security scan parsing (securityguard.ts): long fields keep whole characters at their limits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-guard-text-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_SECURITY_STATE = path.join(dir, 'state');
process.env.TASKDESK_SECURITY_STATUS = path.join(dir, 'state', 'status.json');
const g = await import('./securityguard.ts');

test('parseScan keeps long fields whole at their limits', () => {
  const long = (ch: string, n: number) => `${ch.repeat(n - 1)}\u{1F600}tail`;
  const scan = g.parseScan({
    at: 1,
    ok: false,
    errors: [long('e', 300)],
    counts: {},
    host: { kernel: long('k', 80) },
    ports: [{ port: 443, proto: 'tcp', exposure: 'open', what: long('w', 64) }],
    findings: [
      {
        id: long('i', 200),
        kind: 'host',
        target: long('t', 200),
        image: long('m', 200),
        owners: [long('o', 64)],
        pkg: long('p', 200),
        installed: long('n', 120),
        fixed: [long('f', 120)],
        severity: long('s', 20),
        cves: [long('c', 40)],
        kev: [long('v', 40)],
        why: long('y', 300),
        level: 'act',
        ignored: long('z', 200),
      },
    ],
    fingerprint: long('g', 80),
  });
  assert.ok(scan);
  assert.equal(scan.errors[0], 'e'.repeat(299));
  assert.equal(scan.host.kernel, 'k'.repeat(79));
  assert.equal(scan.ports[0].what, 'w'.repeat(63));
  const f = scan.findings[0];
  assert.equal(f.id, 'i'.repeat(199));
  assert.equal(f.target, 't'.repeat(199));
  assert.equal(f.image, 'm'.repeat(199));
  assert.equal(f.owners?.[0], 'o'.repeat(63));
  assert.equal(f.pkg, 'p'.repeat(199));
  assert.equal(f.installed, 'n'.repeat(119));
  assert.equal(f.fixed[0], 'f'.repeat(119));
  assert.equal(f.severity, 's'.repeat(19));
  assert.equal(f.cves[0], 'c'.repeat(39));
  assert.equal(f.kev[0], 'v'.repeat(39));
  assert.equal(f.why, 'y'.repeat(299));
  assert.equal(f.ignored, 'z'.repeat(199));
  assert.equal(scan.fingerprint, 'g'.repeat(79));

  const wake = g.wakeText({ stale: false, act: [], ports: [], errors: ['a'.repeat(299), `${'x'.repeat(298)}\u{1F600}tail`] } as never);
  assert.ok(wake.endsWith(`The scan had errors: ${'a'.repeat(299)}; ${'x'.repeat(298)}`), JSON.stringify(wake.slice(-80)));
});
