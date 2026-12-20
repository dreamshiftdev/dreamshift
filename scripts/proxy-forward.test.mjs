// The upstream parser of deploy/proxy-forward.mjs: default ports stripped by WHATWG URL, malformed URLs, and host:port[:user:pass].
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUpstream } from '../deploy/proxy-forward.mjs';

test('parseUpstream keeps default ports stripped by WHATWG URL', () => {
  assert.deepEqual(parseUpstream('http://user:pass@proxy.example:80'), { host: 'proxy.example', port: 80, auth: 'user:pass' });
  assert.deepEqual(parseUpstream('https://user:pass@proxy.example:443'), { host: 'proxy.example', port: 443, auth: 'user:pass' });
  assert.deepEqual(parseUpstream('http://user:pass@proxy.example:80/'), { host: 'proxy.example', port: 80, auth: 'user:pass' });
  assert.deepEqual(parseUpstream('https://user:pass@proxy.example:443/'), { host: 'proxy.example', port: 443, auth: 'user:pass' });
  assert.deepEqual(parseUpstream('http://proxy.example'), { host: 'proxy.example', port: 80, auth: '' });
  assert.deepEqual(parseUpstream('https://proxy.example'), { host: 'proxy.example', port: 443, auth: '' });
  assert.deepEqual(parseUpstream('http://user:pass@proxy.example'), { host: 'proxy.example', port: 80, auth: 'user:pass' });
  assert.deepEqual(parseUpstream('https://user:pass@proxy.example'), { host: 'proxy.example', port: 443, auth: 'user:pass' });
  assert.deepEqual(parseUpstream('HTTP://user:pass@proxy.example:80'), { host: 'proxy.example', port: 80, auth: 'user:pass' });
  assert.deepEqual(parseUpstream('HTTPS://user:pass@proxy.example:443'), { host: 'proxy.example', port: 443, auth: 'user:pass' });
});

test('parseUpstream handles explicit non-default ports, encoded credentials and IPv6 hosts', () => {
  assert.deepEqual(parseUpstream('http://user:pass@proxy.example:8080'), { host: 'proxy.example', port: 8080, auth: 'user:pass' });
  assert.deepEqual(parseUpstream('https://user:pass@proxy.example:8443'), { host: 'proxy.example', port: 8443, auth: 'user:pass' });
  assert.deepEqual(parseUpstream('http://proxy.example:443'), { host: 'proxy.example', port: 443, auth: '' });
  assert.deepEqual(parseUpstream('https://proxy.example:80'), { host: 'proxy.example', port: 80, auth: '' });
  assert.deepEqual(parseUpstream('http://u%40x:p%3Ass@[::1]:80'), { host: '::1', port: 80, auth: 'u@x:p:ss' });
});

test('parseUpstream returns null instead of throwing on malformed URLs and invalid ports', () => {
  for (const bad of [
    'http://',
    'https://:443',
    'http://user:pass@proxy.example:bad',
    'http://user:pass@proxy.example:70000',
    'http://user:pass@proxy.example:0',
    'http://bad%ZZ:pass@proxy.example:80',
  ]) {
    assert.equal(parseUpstream(bad), null, bad);
  }
});

test('parseUpstream keeps host:port[:user:pass] parsing and rejects invalid ports', () => {
  assert.deepEqual(parseUpstream('proxy.example:8080:user:pass'), { host: 'proxy.example', port: 8080, auth: 'user:pass' });
  assert.deepEqual(parseUpstream('proxy.example:80:user:pa:ss'), { host: 'proxy.example', port: 80, auth: 'user:pa:ss' });
  assert.deepEqual(parseUpstream('proxy.example:8080'), { host: 'proxy.example', port: 8080, auth: '' });
  for (const bad of ['', 'proxy.example', 'proxy.example:', ':8080', 'proxy.example:0:user:pass', 'proxy.example:65536:user:pass', 'proxy.example:abc:user:pass']) {
    assert.equal(parseUpstream(bad), null, bad);
  }
});
