// The daily check of the programs Dreamshift ships on servers (scripts/shipped-programs.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAMS, issueBody, needed, newestOf, pinned } from './shipped-programs.mjs';

const NOW = Date.parse('2027-01-02T00:00:00Z');
const release = (tag_name, published_at, extra = {}) => ({ tag_name, published_at, ...extra });

test('every pin is found in its install script', () => {
  for (const p of PROGRAMS) assert.match(pinned(p) ?? '', /^\d[\d.]+$/, p.name);
});

test('the newest release is a stable one of that program, old enough to go in', () => {
  const p = PROGRAMS.find((x) => x.name === 'bw');
  const list = [
    release('web-v2027.1.0', '2026-12-01T00:00:00Z'),
    release('cli-v2027.1.0', '2027-01-01T00:00:00Z'),
    release('cli-v2026.12.0', '2026-12-20T00:00:00Z', { prerelease: true }),
    release('cli-v2026.9.0', '2026-09-01T00:00:00Z'),
    release('cli-v2026.11.1', '2026-11-01T00:00:00Z'),
  ];
  assert.equal(newestOf(p, list, NOW), '2026.11.1');
  assert.equal(newestOf(p, [], NOW), null);
});

test('a flaw counts when a newer release exists, or when it is critical or exploited', () => {
  const scan = (Severity) => ({ Results: [{ Target: 'usr/local/bin/headscale', Vulnerabilities: [{ VulnerabilityID: 'CVE-1', Severity }] }] });
  const p = (newest) => [{ name: 'headscale', file: 'x.sh', pinned: '0.29.8', newest }];
  assert.equal(needed(p('0.29.8'), scan('HIGH'), new Set()).length, 0);
  assert.equal(needed(p('0.29.8'), scan('CRITICAL'), new Set()).length, 1);
  assert.equal(needed(p('0.29.8'), scan('HIGH'), new Set(['CVE-1'])).length, 1);
  assert.equal(needed(p('0.29.10'), { Results: [] }, new Set()).length, 0, 'no flaw, no hurry');
  const rows = needed(p('0.29.10'), scan('HIGH'), new Set());
  assert.match(issueBody(rows), /\| headscale \(`x\.sh`\) \| 0\.29\.8 \| 0\.29\.10 \| high \| CVE-1 \|/);
});
