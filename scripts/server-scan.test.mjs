// Server Security's scan report (scripts/server/scan.mjs): the pure parts, without root or Trivy.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildReport, containerPublic, kevSet, hostFiles, liveIgnores, parseApt, parseContainers, parseHost, parseIgnoreFile, parseListeners, parseOwners } from './server/scan.mjs';
import { decide } from './server/broker.mjs';
import { ownPort, parseUfw } from './server/secure.mjs';
import { normalize } from './server/securitysettings.mjs';

const UFW = parseUfw(`Status: active

To                         Action      From
--                         ------      ----
22/tcp                     ALLOW       Anywhere
443/tcp                    ALLOW       Anywhere
`);

const vuln = (pkg, installed, cve, sev, fix = '') => ({ PkgName: pkg, InstalledVersion: installed, VulnerabilityID: cve, Severity: sev, FixedVersion: fix, Title: `${pkg} problem` });

function base(extra = {}) {
  return {
    now: 1_800_000_000_000,
    kev: new Set(['CVE-2026-0001']),
    host: parseHost('running=6.8.0-155-generic\nnewest=6.8.0-157-generic\nreboot_required=1\nreboot_pkgs=linux-image-6.8.0-157-generic'),
    ufw: UFW,
    listeners: parseListeners(
      ['tcp\t22\t0.0.0.0\tsshd\t/usr/sbin/sshd\topenssh-server', 'tcp\t443\t*\theadscale\t/usr/local/bin/headscale\t-', 'tcp\t5432\t127.0.0.1\tpostgres\t/usr/lib/postgresql/17/bin/postgres\tpostgresql-17'].join('\n'),
    ),
    containers: parseContainers(['root\tweb\tnginx:1\tsha256:a\t0.0.0.0:8080->80/tcp, [::]:8080->80/tcp', 'td-alice\tdb\tpostgres:17\tsha256:b\t127.0.0.1:5432->5432/tcp'].join('\n')),
    trivy: [],
    ...extra,
  };
}

test('parseApt splits security updates from the rest', () => {
  const a = parseApt(['openssl/noble-updates,noble-security 3.0.13-0ubuntu3.7 amd64 [upgradable from: 3.0.13-0ubuntu3.6]', 'gh/stable 2.80.0 amd64 [upgradable from: 2.79.0]', 'Listing...'].join('\n'));
  assert.deepEqual(a.security.map((x) => x.pkg), ['openssl']);
  assert.equal(a.security[0].from, '3.0.13-0ubuntu3.6');
  assert.deepEqual(a.other.map((x) => [x.pkg, x.to]), [['gh', '2.80.0']]);
});

test('containers: system Docker publishing on a public address is reachable; rootless Docker only through an open ufw port', () => {
  const c = parseContainers(
    [
      'root\ta\timg:1\tid\t0.0.0.0:80->80/tcp, [::]:80->80/tcp',
      'root\tb\timg:2\tid\t127.0.0.1:80->80/tcp, [::1]:80->80/tcp',
      'root\tc\timg:3\tid\t-',
      'td-alice\td\timg:4\tid\t0.0.0.0:10100-10101->10100-10101/udp, 0.0.0.0:5160->5160/tcp',
    ].join('\n'),
  );
  assert.deepEqual(c[0].published, [{ port: 80, proto: 'tcp' }]);
  const open = new Set(['tcp/5160']);
  assert.deepEqual(c.map((x) => containerPublic(x, open)), [true, false, false, true]);
  assert.equal(containerPublic(c[3], new Set()), false, 'ufw blocks it');
});

test('containers: ports bound only to the Dreamshift network are not public', () => {
  const c = parseContainers(
    [
      'root\ta\timg:1\tid\t100.64.0.12:8080->80/tcp',
      'root\tb\timg:2\tid\t[fd7a:115c:a1e0::1]:8080->80/tcp',
      'root\tc\timg:3\tid\t100.64.0.12:8080->80/tcp, 0.0.0.0:8443->443/tcp',
    ].join('\n'),
  );
  assert.deepEqual(c.map((x) => x.published), [[], [], [{ port: 8443, proto: 'tcp' }]]);
  assert.deepEqual(c.map((x) => containerPublic(x, new Set())), [false, false, true]);
});

test('a host package is reachable only when its program listens on a port the internet reaches', () => {
  const r = buildReport(
    base({
      trivy: [
        {
          kind: 'host',
          data: {
            Results: [
              { Target: 'ubuntu', Vulnerabilities: [vuln('openssh-server', '1:9.6p1-3', 'CVE-2026-1000', 'HIGH', '1:9.6p1-4'), vuln('postgresql-17', '17.1', 'CVE-2026-1001', 'HIGH', '17.2')] },
              { Target: 'usr/local/bin/headscale', Vulnerabilities: [vuln('golang.org/x/net', 'v0.30.0', 'CVE-2026-1002', 'HIGH', '0.31.0')] },
            ],
          },
        },
      ],
    }),
  );
  const by = Object.fromEntries(r.findings.map((f) => [f.pkg, f]));
  assert.equal(by['openssh-server'].exposed, true);
  assert.equal(by['openssh-server'].level, 'act');
  assert.match(by['openssh-server'].why, /22\/tcp/);
  assert.equal(by['golang.org/x/net'].exposed, true, 'a binary is matched by its path');
  assert.equal(by['postgresql-17'].exposed, false, 'loopback only');
  const tail = buildReport(
    base({
      listeners: parseListeners('tcp\t443\t100.64.0.9\ttailscaled\t/usr/sbin/tailscaled\ttailscale\ntcp\t443\t192.0.2.1\theadscale\t/usr/local/bin/headscale\t-'),
      trivy: [{ kind: 'host', data: { Results: [{ Target: 'usr/sbin/tailscaled', Vulnerabilities: [vuln('golang.org/x/net', 'v1', 'CVE-2026-1003', 'HIGH', '2')] }] } }],
    }),
  );
  assert.equal(tail.findings[0].exposed, false, 'the same port open for another program on another address does not count');
  assert.equal(by['postgresql-17'].level, 'watch');
});

test('images: reachable when a container publishes publicly; known exploited always acts and is never ignored', () => {
  const r = buildReport(
    base({
      trivy: [
        { kind: 'image', image: 'nginx:1', data: { Results: [{ Target: 'nginx:1 (debian 12)', Vulnerabilities: [vuln('libssl3', '3.0.1', 'CVE-2026-2000', 'HIGH', '3.0.2')] }] } },
        { kind: 'image', image: 'postgres:17', data: { Results: [{ Target: 'postgres:17 (debian 12)', Vulnerabilities: [vuln('zlib1g', '1.2', 'CVE-2026-0001', 'MEDIUM'), vuln('perl', '5.36', 'CVE-2026-2001', 'CRITICAL')] }] } },
      ],
      ignoreRules: parseIgnoreFile('postgres .*  # dev database, loopback only\nbad'),
    }),
  );
  const by = Object.fromEntries(r.findings.map((f) => [f.pkg, f]));
  assert.equal(by.libssl3.exposed, true);
  assert.equal(by.libssl3.level, 'act');
  assert.deepEqual(by.zlib1g.kev, ['CVE-2026-0001']);
  assert.equal(by.zlib1g.level, 'act');
  assert.equal(by.zlib1g.ignored, undefined, 'KEV is never ignored');
  assert.equal(by.perl.ignored, 'dev database, loopback only');
  assert.equal(by.perl.level, 'info');
  assert.deepEqual(by.zlib1g.owners, ['td-alice']);
  assert.equal(r.findings[0].pkg, 'zlib1g', 'KEV first');
  assert.equal(r.counts.kev, 1);
});

test('a host program and package listening on two open ports name both in the finding', () => {
  const r = buildReport(
    base({
      ufw: parseUfw('Status: active\n\nTo                         Action      From\n--                         ------      ----\n80/tcp                     ALLOW       Anywhere\n443/tcp                    ALLOW       Anywhere\n'),
      listeners: parseListeners(
        ['tcp\t80\t0.0.0.0\tnginx\t/usr/sbin/nginx\tnginx', 'tcp\t443\t0.0.0.0\tnginx\t/usr/sbin/nginx\tnginx'].join('\n'),
      ),
      trivy: [{ kind: 'host', data: { Results: [{ Target: 'usr/sbin/nginx', Vulnerabilities: [vuln('libssl3', '3.0.1', 'CVE-2026-3000', 'HIGH', '3.0.2')] }] } }],
    }),
  );
  const f = r.findings[0];
  assert.equal(f.exposed, true);
  assert.equal(f.why, 'listens on 80/tcp (nginx), 443/tcp (nginx), open to the internet');
});

test('images: one image under two tags is reachable when either container publishes publicly', () => {
  const r = buildReport(
    base({
      containers: parseContainers(['root\tinternal\tnginx:1\tsha256:a\t80/tcp', 'td-alice\tother\tredis:8\tsha256:c\t-', 'root\tpublic\tweb:prod\tsha256:a\t0.0.0.0:8080->80/tcp'].join('\n')),
      // scan.sh scans the id once, under the first name.
      trivy: [
        { kind: 'image', image: 'nginx:1', data: { Results: [{ Target: 'nginx:1 (debian 12)', Vulnerabilities: [vuln('libssl3', '3.0.1', 'CVE-2026-0001', 'HIGH', '3.0.2')] }] } },
        { kind: 'image', image: 'redis:8', data: { Results: [{ Target: 'redis:8 (debian 12)', Vulnerabilities: [vuln('zlib1g', '1.2', 'CVE-2026-2000', 'HIGH', '1.3')] }] } },
      ],
    }),
  );
  const by = Object.fromEntries(r.findings.map((f) => [f.pkg, f]));
  assert.equal(by.libssl3.exposed, true);
  assert.match(by.libssl3.why, /^container public publishes/);
  assert.deepEqual(by.libssl3.images, ['nginx:1', 'web:prod']);
  assert.equal(by.zlib1g.exposed, false, 'another image stays unreachable');
  assert.deepEqual(by.zlib1g.images, ['redis:8'], 'one name: written too');
  // The broker finds the container by either name.
  const settings = normalize({ mode: 'full' }, r.at);
  const d = decide({ by: 'bot', action: 'stop-container', args: { name: 'public', owner: 'root' } }, { now: r.at, settings, scan: r, containers: r.containers });
  assert.equal(d.ok, true, d.message);
  assert.deepEqual(d.run, [['docker', 'stop', 'public']]);
});

test('the running kernel is one finding; other kernels and headers are left out', () => {
  const r = buildReport(
    base({
      trivy: [
        {
          kind: 'host',
          data: {
            Results: [
              {
                Target: 'ubuntu',
                Vulnerabilities: [
                  vuln('linux-image-6.8.0-155-generic', '6.8.0-155.1', 'CVE-2026-3000', 'CRITICAL', '6.8.0-157.1'),
                  vuln('linux-modules-6.8.0-155-generic', '6.8.0-155.1', 'CVE-2026-3001', 'HIGH'),
                  vuln('linux-image-6.8.0-157-generic', '6.8.0-157.1', 'CVE-2026-3002', 'CRITICAL'),
                ],
              },
            ],
          },
        },
      ],
    }),
  );
  assert.equal(r.findings.length, 1);
  const k = r.findings[0];
  assert.equal(k.kind, 'kernel');
  assert.deepEqual(k.cves, ['CVE-2026-3000', 'CVE-2026-3001']);
  assert.deepEqual(k.fixed, ['6.8.0-157-generic']);
  assert.equal(k.level, 'act', 'CRITICAL and a reboot fixes it');
  assert.equal(r.host.rebootRequired, true);
});

test('the fingerprint changes with act/watch findings and open ports, not with info ones', () => {
  const one = buildReport(base({ trivy: [{ kind: 'image', image: 'x:1', data: { Results: [{ Target: 'x', Vulnerabilities: [vuln('a', '1', 'CVE-1', 'HIGH')] }] } }] }));
  const two = buildReport(base({ trivy: [{ kind: 'image', image: 'x:1', data: { Results: [{ Target: 'x', Vulnerabilities: [vuln('a', '1', 'CVE-1', 'HIGH'), vuln('b', '1', 'CVE-2', 'LOW')] }] } }] }));
  assert.equal(one.findings.find((f) => f.pkg === 'a').level, 'info');
  assert.equal(one.fingerprint, two.fingerprint);
  const three = buildReport(base({ trivy: [{ kind: 'image', image: 'x:1', data: { Results: [{ Target: 'x', Vulnerabilities: [vuln('a', '1', 'CVE-1', 'HIGH', '2')] }] } }] }));
  assert.notEqual(one.fingerprint, three.fingerprint);
  const four = buildReport(base({ ufw: parseUfw('Status: active\n\n22/tcp                     ALLOW       Anywhere\n') }));
  assert.notEqual(buildReport(base()).fingerprint, four.fingerprint);
});

test('ignore entries run out; KEV ids and bad lines are handled', () => {
  assert.deepEqual(liveIgnores([{ id: 'a', reason: 'r', until: 10 }, { id: 'b', reason: 'r', until: 30 }, { id: 3 }], 20).map((x) => x.id), ['b']);
  assert.equal(kevSet({ vulnerabilities: [{ cveID: 'CVE-1' }, {}] }).size, 1);
  assert.equal(parseIgnoreFile('[ x # broken regex').length, 0);
});

test('report from a raw folder: missing KEV list and a failed scan are named', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-scan-'));
  fs.writeFileSync(path.join(dir, 'host.txt'), 'running=6.8.0-1-generic\nnewest=6.8.0-1-generic\nreboot_required=0\n');
  fs.writeFileSync(path.join(dir, 'trivy-image-1.json'), '{not json');
  fs.writeFileSync(path.join(dir, 'errors.txt'), 'apt-get update failed\n');
  const out = path.join(dir, 'scan.json');
  execFileSync(process.execPath, [fileURLToPath(new URL('./server/scan.mjs', import.meta.url)), 'report', '--raw', dir, '--out', out], { stdio: 'pipe' });
  const r = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /KEV/.test(e)));
  assert.ok(r.errors.some((e) => /apt-get update/.test(e)));
  assert.ok(r.errors.some((e) => /image/.test(e)));
  assert.equal((fs.statSync(out).mode & 0o777).toString(8), '644');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scan.sh: off while Server Security is off (timer), pinned Trivy with a checksum', () => {
  const sh = fs.readFileSync(new URL('./server/scan.sh', import.meta.url), 'utf8');
  assert.match(sh, /"\$MODE" = timer \] && \[ "\$SEC_MODE" = off \]/);
  assert.doesNotMatch(sh, /docker (pull|run|rm|stop)/, 'the scan changes nothing');
  const t = fs.readFileSync(new URL('./server/trivy.sh', import.meta.url), 'utf8');
  assert.match(t, /^VERSION=\d+\.\d+\.\d+$/m);
  assert.match(t, /^SHA_AMD64=[0-9a-f]{64}$/m);
  assert.match(t, /^SHA_ARM64=[0-9a-f]{64}$/m);
  assert.match(t, /sha256sum -c/);
});

test('shadow scans write the simulated pins under their own state directory', () => {
  const sh = fs.readFileSync(new URL('./server/scan.sh', import.meta.url), 'utf8');
  assert.match(sh, /--shadow\) MODE=shadow/);
  assert.match(sh, /TASKDESK_SECURITY_DIR:-\/var\/lib\/taskdesk-security-shadow/);
  const shadow = sh.split('# --- Ubuntu:')[1].split('else')[0];
  assert.match(shadow, /--pins "\$STATE_DIR\/shadow-pins"/);
  assert.doesNotMatch(shadow, /apply_settings|apt-update\.sh|auto-reboot\.sh/);
});

test('a host finding names who delivers its fix: a system package, Dreamshift, or nobody known', () => {
  const data = {
    Results: [
      { Target: 'host (ubuntu 24.04)', Class: 'os-pkgs', Vulnerabilities: [vuln('openssl', '3', 'CVE-1', 'HIGH', '4')] },
      { Target: 'usr/sbin/tailscaled', Class: 'lang-pkgs', Vulnerabilities: [vuln('stdlib', '1', 'CVE-2', 'HIGH', '2')] },
      { Target: 'usr/local/bin/headscale', Class: 'lang-pkgs', Vulnerabilities: [vuln('stdlib', '1', 'CVE-2', 'HIGH', '2')] },
      { Target: 'opt/mine/app', Class: 'lang-pkgs', Vulnerabilities: [vuln('stdlib', '1', 'CVE-2', 'HIGH', '2')] },
      { Target: 'Node.js', Class: 'lang-pkgs', Vulnerabilities: [{ ...vuln('tar', '6', 'CVE-3', 'HIGH', '7'), PkgPath: 'usr/lib/node_modules/npm/node_modules/tar/package.json' }, { ...vuln('tar', '6', 'CVE-3', 'HIGH', '7'), PkgPath: 'opt/mine/tar/package.json' }] },
    ],
  };
  assert.deepEqual(hostFiles(data), ['opt/mine/app', 'opt/mine/tar/package.json', 'usr/lib/node_modules/npm/node_modules/tar/package.json', 'usr/local/bin/headscale', 'usr/sbin/tailscaled']);
  const owners = parseOwners('usr/sbin/tailscaled\ttailscale\nusr/lib/node_modules/npm/node_modules/tar/package.json\tnodejs\n');
  const r = buildReport(base({ owners, trivy: [{ kind: 'host', data }] }));
  const by = Object.fromEntries(r.findings.map((f) => [f.target, f.system ?? f.dreamshift ?? null]));
  assert.deepEqual(r.findings.filter((f) => f.place).map((f) => f.target), ['Node.js'], 'copies under one target say where they lie');
  const held = buildReport(base({ owners, held: new Set(['tailscale']), trivy: [{ kind: 'host', data }] }));
  assert.deepEqual(held.findings.filter((f) => f.held).map((f) => f.target), ['usr/sbin/tailscaled']);
  assert.deepEqual(by, { 'host (ubuntu 24.04)': 'openssl', 'usr/sbin/tailscaled': 'tailscale', 'usr/local/bin/headscale': true, 'opt/mine/app': null, 'Node.js': null });
});

test('a port is Dreamshift\'s own only with the program that belongs there', () => {
  assert.ok(ownPort({ proto: 'tcp', port: 443, unit: 'taskdesk-headscale.service' }));
  assert.ok(!ownPort({ proto: 'tcp', port: 443, what: 'headscale' }), 'a name alone proves nothing');
  assert.ok(ownPort({ proto: 'tcp', port: 9444, unit: 'taskdesk.service' }, { signinPort: 9444 }));
  assert.ok(!ownPort({ proto: 'tcp', port: 8444, unit: 'taskdesk.service' }), 'sign-in is off');
  const listeners = parseListeners('tcp\t443\t*\theadscale\t/usr/local/bin/headscale\t-\ttaskdesk-headscale.service\ntcp\t8444\t*\tnode\t/usr/bin/node\tnodejs\t-\n');
  const r = buildReport(base({ listeners, signinPort: 8444 }));
  assert.deepEqual(r.ports.map((p) => [p.port, !!p.own]).sort(), [[443, true], [8444, false]]);
});

test('a published port range: one entry, reachable when the firewall opens any port of it', () => {
  const [c] = parseContainers('td-alice\tcalls\tvoice:1\t-\t0.0.0.0:10100-10199->10100-10199/udp, 0.0.0.0:7000->7000/tcp\n');
  assert.deepEqual(c.published, [{ port: 10100, to: 10199, proto: 'udp' }, { port: 7000, proto: 'tcp' }]);
  assert.ok(containerPublic(c, new Set(['udp/10150'])));
  assert.ok(!containerPublic(c, new Set(['udp/10200'])));
});

test('a system package keeps every fixed version, so an update can be held against the newest', () => {
  const fixes = ['1.2', '1.3', '1.4', '1.5', '1.6', '1.7'];
  const data = { Results: [{ Target: 'host (ubuntu 24.04)', Class: 'os-pkgs', Vulnerabilities: fixes.map((f, i) => vuln('thing', '1', `CVE-${i}`, 'HIGH', f)) }] };
  assert.deepEqual(buildReport(base({ trivy: [{ kind: 'host', data }] })).findings[0].fixed, fixes);
});
