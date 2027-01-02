#!/usr/bin/env node
// The programs Dreamshift installs on servers in a pinned version are ours to update: Server Security tells an admin
// nothing about them while there is no newer version in Dreamshift (server/securitytriage.ts, `dreamshift`). So
// .github/workflows/shipped-programs.yml scans the pinned versions every day, and this keeps one open issue (label
// `shipped-programs`) as long as one of them has a known flaw that a newer release may fix, or a critical or already
// exploited one without a newer release.
//   node scripts/shipped-programs.mjs --scan trivy.json --kev kev.json            prints the issue's text
//   node scripts/shipped-programs.mjs --scan trivy.json --kev kev.json --issue    opens, updates or closes the issue
// The list goes with OWN_PROGRAMS in scripts/server/scan.mjs (the ACP agents move by themselves: acp-pins.yml).
// Trivy reads Go programs; one built another way (bw) only shows up here when it learns to.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { compareVersions } from './acp-pins.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DAY = 86_400_000;
export const LABEL = 'shipped-programs';
const TITLE = 'Programs we ship on servers need a newer version';

/** `days`: how old a release must be before it goes in (CLAUDE.md, "Supply chain"). `tag`: its release tags. */
export const PROGRAMS = [
  { name: 'headscale', file: 'scripts/install-headscale.sh', pin: /^VERSION=(\S+)$/m, repo: 'juanfont/headscale', tag: /^v([\d.]+)$/, days: 3 },
  { name: 'wireproxy', file: 'scripts/server/browser-exit.sh', pin: /^WIREPROXY_VERSION=v(\S+)$/m, repo: 'whyvl/wireproxy', tag: /^v([\d.]+)$/, days: 3 },
  { name: 'trivy', file: 'scripts/server/trivy.sh', pin: /^VERSION=(\S+)$/m, repo: 'aquasecurity/trivy', tag: /^v([\d.]+)$/, days: 7 },
  { name: 'bw', file: 'scripts/install-bw.sh', pin: /^BW_VERSION=(\S+)$/m, repo: 'bitwarden/clients', tag: /^cli-v([\d.]+)$/, days: 3 },
  // 1Password names only its newest version, without a date.
  { name: 'op', file: 'scripts/install-op.sh', pin: /^OP_VERSION=(\S+)$/m, url: 'https://app-updates.agilebits.com/check/1/0/CLI2/en/2.0.0/N', days: 3 },
];

export const pinned = (p, text = fs.readFileSync(path.join(ROOT, p.file), 'utf8')) => p.pin.exec(text)?.[1] ?? null;

/** GitHub's releases → the newest stable version that is old enough, or null. Pure. */
export function newestOf(p, releases, now) {
  const versions = releases
    .filter((r) => !r.draft && !r.prerelease && now - Date.parse(r.published_at) >= p.days * DAY)
    .flatMap((r) => p.tag.exec(r.tag_name)?.[1] ?? []);
  return versions.sort(compareVersions).at(-1) ?? null;
}

/** The scan, the pins and the newest versions → the programs someone must look at. Pure. */
export function needed(programs, scan, kev) {
  return programs.flatMap((p) => {
    const vulns = (scan?.Results ?? []).filter((r) => path.basename(String(r.Target ?? '')) === p.name).flatMap((r) => r.Vulnerabilities ?? []);
    const ids = [...new Set(vulns.map((v) => v.VulnerabilityID))].sort();
    const exploited = ids.filter((id) => kev.has(id));
    const critical = vulns.some((v) => v.Severity === 'CRITICAL');
    const newer = p.newest && p.pinned && compareVersions(p.newest, p.pinned) > 0 ? p.newest : null;
    return ids.length && (newer || critical || exploited.length) ? [{ ...p, ids, exploited, critical, newer }] : [];
  });
}

export function issueBody(rows) {
  return [
    'The daily check found known flaws (HIGH or CRITICAL) in programs that Dreamshift installs on servers in a pinned version. Admins are not told about these, because only a Dreamshift update fixes them.',
    '',
    '| Program | Pinned | Newer release | Worst | Flaws |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map((r) => `| ${r.name} (\`${r.file}\`) | ${r.pinned} | ${r.newer ?? 'none yet'} | ${r.exploited.length ? 'known exploited' : r.critical ? 'critical' : 'high'} | ${r.ids.slice(0, 12).join(', ')}${r.ids.length > 12 ? ` and ${r.ids.length - 12} more` : ''} |`),
    '',
    'Move the version and its checksums in the file named, once the release is old enough (CLAUDE.md, "Supply chain"). Read its release notes first: a newer release may not fix every flaw listed. This issue updates itself every day and closes once nothing is left.',
  ].join('\n');
}

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 << 20 });

async function newest(p, now) {
  if (p.repo) return newestOf(p, JSON.parse(gh('api', `repos/${p.repo}/releases?per_page=100`)), now);
  const r = await fetch(p.url, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${p.url}: ${r.status}`);
  const { version } = await r.json();
  return /^[\d.]+$/.test(version ?? '') ? version : null;
}

async function main(argv) {
  const opt = (name) => argv[argv.indexOf(name) + 1];
  const scan = JSON.parse(fs.readFileSync(opt('--scan'), 'utf8'));
  const kev = new Set(JSON.parse(fs.readFileSync(opt('--kev'), 'utf8')).vulnerabilities.map((v) => v.cveID));
  const now = Date.now();
  const programs = [];
  for (const p of PROGRAMS) programs.push({ ...p, pinned: pinned(p), newest: await newest(p, now) });
  for (const p of programs) console.log(`${p.name}: pinned ${p.pinned}, newest old enough ${p.newest}`);
  const rows = needed(programs, scan, kev);
  const body = rows.length ? issueBody(rows) : '';
  console.log(body || 'Nothing to do.');
  if (!argv.includes('--issue')) return;
  const open = JSON.parse(gh('issue', 'list', '--label', LABEL, '--state', 'open', '--json', 'number,body'))[0];
  if (!body) {
    if (open) gh('issue', 'close', String(open.number), '--comment', 'The pinned versions have no such flaw any more.');
  } else if (open) {
    if (open.body.trim() !== body.trim()) gh('issue', 'edit', String(open.number), '--body', body);
  } else {
    gh('label', 'create', LABEL, '--force', '--description', 'A program Dreamshift installs on servers needs a newer version', '--color', 'd93f0b');
    gh('issue', 'create', '--title', TITLE, '--label', LABEL, '--body', body);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) await main(process.argv.slice(2));
