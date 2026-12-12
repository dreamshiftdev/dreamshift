import { test } from 'node:test';
import assert from 'node:assert/strict';
import { internalAddress, isAutomatic, ownText, senderVerified, serversFor, toEmail, isAddress } from './email.ts';

const headers = (h: Record<string, string>) => ({ headers: new Map(Object.entries(h)) }) as never;

test('a sender counts only when the provider confirmed the From domain', () => {
  const from = 'ada@example.com';
  const G = ['google.com'];
  assert.equal(senderVerified(['mx.google.com; dkim=pass header.i=@example.com header.s=s1; spf=pass smtp.mailfrom=ada@example.com; dmarc=pass (p=NONE) header.from=example.com'], from, G), true);
  assert.equal(senderVerified(['mx.google.com; dkim=pass header.d=example.com'], from, G), true);
  assert.equal(senderVerified(['mx.google.com; spf=pass smtp.mailfrom=bounce@mail.example.com'], from, G), true, 'a subdomain of the From domain');
  assert.equal(senderVerified(['mx.google.com; dkim=pass header.d=evil.test; spf=pass smtp.mailfrom=x@evil.test; dmarc=fail header.from=example.com'], from, G), false, 'signed, but by another domain');
  assert.equal(senderVerified(['mx.google.com; dkim=none; spf=softfail smtp.mailfrom=example.com; dmarc=fail header.from=example.com'], from, G), false);
  assert.equal(senderVerified(['mx.google.com; dmarc=pass header.from=evil.test'], from, G), false);
  assert.equal(senderVerified([], from, G), false, 'no header: not confirmed');
  assert.equal(senderVerified(['mx.google.com; dkim=pass header.d=notexample.com'], from, G), false, 'a domain that only ends the same');
  assert.equal(senderVerified(['mx.evil.test; dmarc=pass header.from=example.com'], from, G), false, 'a header the provider did not add');
  assert.equal(senderVerified(['mx.evil.test; dmarc=pass header.from=example.com', 'mx.google.com; dmarc=fail header.from=example.com'], from, G), false, 'a forged header on top');
  assert.equal(senderVerified(['mx.evil.test; dmarc=pass header.from=example.com', 'mx.google.com; dmarc=pass header.from=example.com'], from, G), true, 'the provider\'s own header further down');
  assert.equal(senderVerified(['mx.google.com; spf=fail (example.com: smtp.mailfrom=ada@example.com) smtp.mailfrom=evil.test; dkim=pass (smtp.mailfrom=example.com) header.d=evil.test'], from, G), false, 'text in comments does not count');
  assert.equal(senderVerified(['mx.google.com; dkim=pass header.d=evil.test; dmarc=pass header.from=evil.test; spf=none header.from=example.com'], from, G), false, 'a property of another clause does not count');
  assert.equal(senderVerified(['mx.google.com; dmarc=pass'], from, G), false, 'dmarc without the domain');
  assert.equal(senderVerified(['mx.google.com; dkim=pass header.d=com'], from, G), false, 'a top-level domain alone');
  assert.equal(senderVerified(['mx.google.com; dmarc=pass header.from=example.com'], from, []), false, 'no trusted provider');
});

test('mail servers on internal networks are refused', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.1.1', '100.64.0.5', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) assert.equal(internalAddress(ip), true, ip);
  for (const ip of ['203.0.113.7', '198.51.100.20', '2a00:1450::1']) assert.equal(internalAddress(ip), false, ip);
});

test('only what the person wrote, not the quoted mail or the signature', () => {
  assert.equal(ownText('Yes, do it.\n\nOn Mon, 7 Dec 2026 at 22:01, Taskdesk <agent@example.com> wrote:\n> Shall I?\n'), 'Yes, do it.');
  assert.equal(ownText('2\n\nOn Mon, 7 Dec 2026 at 22:01, Taskdesk Agent\n<agent@example.com> wrote:\n> 1. Yes\n'), '2');
  assert.equal(ownText('Ja\n\nAm 07.12.2026 um 22:01 schrieb Taskdesk <agent@example.com>:\n> Frage'), 'Ja');
  assert.equal(ownText('Thanks\n-- \nAda Lovelace\nAnalytical Engines'), 'Thanks');
  assert.equal(ownText('Top\n\n-----Original Message-----\nFrom: x'), 'Top');
  assert.equal(ownText('Line one\n> quoted\nLine two'), 'Line one\nLine two');
  // Sign-offs without a "-- " line.
  assert.equal(ownText('What is 17 times 23?\n\nMit freundlichen Grüßen\nAda Lovelace'), 'What is 17 times 23?');
  assert.equal(ownText('Please book it.\n\nBest regards,\nAda Lovelace\nCEO, Example Ltd\n+49 30 1234567'), 'Please book it.');
  assert.equal(ownText('Passt so.\nLG\nAda'), 'Passt so.');
  assert.equal(ownText('Do it\n\nCheers'), 'Do it');
  assert.equal(ownText('Go ahead.\n\nSent from my iPhone'), 'Go ahead.');
  assert.equal(ownText('Go ahead.\n\nThanks,\nAda\n\nVon meinem iPhone gesendet'), 'Go ahead.');
  assert.equal(ownText('Thanks'), 'Thanks', 'a mail that is only a thank-you stays');
  assert.equal(ownText('Thanks!\nAda'), 'Thanks!\nAda', 'nothing before the sign-off: kept');
  assert.equal(ownText('Draft a mail that ends with\nBest regards\nand then a long paragraph that explains what the mail should say in much more detail than a name.'), 'Draft a mail that ends with\nBest regards\nand then a long paragraph that explains what the mail should say in much more detail than a name.', 'a long line after it: not a signature');
  assert.equal(ownText('Best regards is a good closing?\nYes or no.'), 'Best regards is a good closing?\nYes or no.', 'the phrase inside a sentence stays');
});

test('a P.S. below the sign-off reaches the agent: the sign-off and the name above it are cut, the P.S. stays', () => {
  assert.equal(ownText('Can you move the review to next week?\n\nThanks!\nSam\n\nP.S. Friday works, Thursday does not.'), 'Can you move the review to next week?\n\nP.S. Friday works, Thursday does not.');
  assert.equal(ownText('Kannst du den Termin verschieben?\n\nViele Grüße\nJan\n\nPS: Freitag geht, Donnerstag nicht.'), 'Kannst du den Termin verschieben?\n\nPS: Freitag geht, Donnerstag nicht.');
  assert.equal(ownText('Please send me the report.\n\nBest,\nAnna\nPS use the March numbers\n\nSent from my iPhone'), 'Please send me the report.\n\nPS use the March numbers');
  assert.equal(ownText('Ok.\n\nCheers,\nAda\n\nP. S. one more thing\n\nP.P.S. and another'), 'Ok.\n\nP. S. one more thing\n\nP.P.S. and another');
  assert.equal(ownText('Sure.\n\nThanks\nAda\n\np.s. the slides are attached'), 'Sure.\n\np.s. the slides are attached');
  assert.equal(ownText('Book it.\n\nP.S. the window seat.\n\nBest regards,\nAda Lovelace'), 'Book it.\n\nP.S. the window seat.', 'a P.S. above the sign-off, as before');
  assert.equal(ownText('Here are the numbers.\nPS: the March ones come tomorrow.'), 'Here are the numbers.\nPS: the March ones come tomorrow.', 'nothing to cut: the text as it came');
  assert.equal(ownText('Can you check the server?\nps aux shows two node processes.\n\nThanks,\nAda'), 'Can you check the server?\nps aux shows two node processes.', 'a line starting with the ps command is no P.S.');
});

test('auto-replies, lists and bounces are never answered', () => {
  assert.equal(isAutomatic(headers({ 'auto-submitted': 'auto-replied' }), 'ada@example.com'), true);
  assert.equal(isAutomatic(headers({ 'auto-submitted': 'no' }), 'ada@example.com'), false);
  assert.equal(isAutomatic(headers({ precedence: 'bulk' }), 'ada@example.com'), true);
  assert.equal(isAutomatic(headers({ 'list-id': '<x.example.com>' }), 'ada@example.com'), true);
  assert.equal(isAutomatic(headers({}), 'MAILER-DAEMON@example.com'), true);
  assert.equal(isAutomatic(headers({}), 'noreply@example.com'), true);
  assert.equal(isAutomatic(headers({}), 'ada@example.com'), false);
});

test('servers of the common providers; Outlook says why it cannot', () => {
  assert.deepEqual(serversFor('agent@gmail.com'), { imap: { host: 'imap.gmail.com', port: 993, secure: true }, smtp: { host: 'smtp.gmail.com', port: 465, secure: true }, authserv: ['google.com'] }); // private-scan: allow made-up address at a public provider domain
  assert.equal(serversFor('agent@icloud.com').smtp.port, 587); // private-scan: allow made-up address at a public provider domain
  assert.equal(serversFor('a@gmx.de').imap.host, 'imap.gmx.net'); // private-scan: allow made-up address at a public provider domain
  assert.throws(() => serversFor('a@outlook.com'), /no longer allow app passwords/); // private-scan: allow made-up address at a public provider domain
  assert.throws(() => serversFor('a@example.org'), /does not know the mail servers of example.org/);
  assert.deepEqual(serversFor('a@example.org', { imapHost: 'imap.example.org', smtpHost: 'smtp.example.org', smtpPort: 587 }), {
    imap: { host: 'imap.example.org', port: 993, secure: true },
    smtp: { host: 'smtp.example.org', port: 587, secure: false },
    authserv: ['example.org'],
  });
  assert.throws(() => serversFor('a@example.org', { imapHost: 'bad host!', smtpHost: 'x' }), /does not know/);
  // A Google Workspace domain on Gmail's servers: Google's own headers count, not gmail.com's.
  assert.deepEqual(serversFor('a@example.org', { imapHost: 'imap.gmail.com', smtpHost: 'smtp.gmail.com' }).authserv, ['google.com']);
  assert.deepEqual(serversFor('a@example.org', { imapHost: 'imap.gmail.com', smtpHost: 'smtp.gmail.com', authserv: 'example.net' }).authserv, ['example.net']);
  assert.deepEqual(serversFor('a@example.org', { imapHost: 'mail.example.org:143', smtpHost: 'mail.example.org:587' }), {
    imap: { host: 'mail.example.org', port: 143, secure: false },
    smtp: { host: 'mail.example.org', port: 587, secure: false },
    authserv: ['example.org'],
  });
});

test('addresses and mail text', () => {
  assert.equal(isAddress('ada@example.com'), true);
  assert.equal(isAddress('ada at example'), false);
  assert.equal(isAddress('"a"@example.com'), false);
  assert.equal(toEmail('See [the PR](https://example.com/1) and ![x](https://example.com/a.png)\n\n\n\nok'), 'See the PR (https://example.com/1) and https://example.com/a.png\n\nok');
});
