// Unit tests for the security settings and helpers. Env is set before the app modules load.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';

const dir = mkdtempSync(join(tmpdir(), 'qr-unit-'));
process.env.DATA_DIR = dir;
const { config } = await import('../src/config.js');
const { clientIp } = await import('../src/http.js');
const { privateAddr, checkWebhookUrl, post } = await import('../src/webhooks.js');
const { geoFor, recordScan, SCAN_LIMIT } = await import('../src/analytics.js');
const { db, run, get, all } = await import('../src/db.js');
const { cleanupOrphans, UNVERIFIED_DOMAIN_TTL } = await import('../src/api.js');
const { renderQR } = await import('../src/qr.js');
const { safeUrl } = await import('../public/js/qr-content.js');
const { hmac, sha256 } = await import('../src/security.js');

test.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const req = (headers, remote = '10.0.0.9') => ({ headers, socket: { remoteAddress: remote } });
const withConfig = (patch, fn) => { const old = { ...config }; Object.assign(config, patch); try { return fn(); } finally { Object.assign(config, old); } };

test('client IP: defaults keep the original behavior', () => {
  assert.equal(config.trustProxyHops, 0);
  assert.equal(config.trustCloudflare, false);
  assert.equal(withConfig({ trustProxy: false }, () => clientIp(req({ 'x-forwarded-for': '1.1.1.1', 'x-real-ip': '2.2.2.2' }))), '10.0.0.9');
  assert.equal(withConfig({ trustProxy: true }, () => clientIp(req({ 'x-forwarded-for': '1.1.1.1, 3.3.3.3', 'x-real-ip': '2.2.2.2' }))), '2.2.2.2');
  assert.equal(withConfig({ trustProxy: true }, () => clientIp(req({ 'x-forwarded-for': '1.1.1.1, 3.3.3.3' }))), '1.1.1.1');
  assert.equal(clientIp(req({ 'cf-connecting-ip': '9.9.9.9' })), '10.0.0.9', 'CF header ignored by default');
});

test('client IP: TRUST_PROXY_HOPS takes the entry the trusted proxies added', () => {
  const r = req({ 'x-forwarded-for': '6.6.6.6, 1.1.1.1, 172.16.0.2', 'x-real-ip': '6.6.6.6' });
  assert.equal(withConfig({ trustProxy: true, trustProxyHops: 1 }, () => clientIp(r)), '172.16.0.2');
  assert.equal(withConfig({ trustProxy: true, trustProxyHops: 2 }, () => clientIp(r)), '1.1.1.1');
  assert.equal(withConfig({ trustProxy: true, trustProxyHops: 5 }, () => clientIp(r)), '6.6.6.6', 'short chain falls back to the left-most entry');
});

test('client IP: TRUST_CLOUDFLARE uses CF-Connecting-IP', () => {
  assert.equal(withConfig({ trustCloudflare: true }, () => clientIp(req({ 'cf-connecting-ip': '9.9.9.9' }))), '9.9.9.9');
});

test('webhooks: private, benchmark and NAT64 addresses are refused', async () => {
  for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '198.18.0.1', '198.19.255.255', '0.0.0.0', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '64:ff9b::808:808']) {
    assert.equal(privateAddr(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '198.20.0.1', '2606:4700::1111']) assert.equal(privateAddr(ip), false, ip);
  await assert.rejects(checkWebhookUrl('https://198.18.0.5/hook'), /public server/);
  await assert.rejects(checkWebhookUrl('https://[64:ff9b::a00:1]/hook'), /public server/);
  const ok = await checkWebhookUrl('https://8.8.8.8/hook');
  assert.equal(ok.addrs[0].address, '8.8.8.8');
});

test('webhooks: the request goes to the checked address, not a fresh DNS lookup', async () => {
  let connections = 0;
  const srv = net.createServer(s => { connections++; s.destroy(); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  // "rebind.invalid" can't resolve, so a connection proves the pinned address was used.
  await assert.rejects(post(new URL(`https://rebind.invalid:${port}/x`), { address: '127.0.0.1', family: 4 }, {}, '{}'));
  srv.close();
  assert.equal(connections, 1);
});

test('scans: Cloudflare location headers only with TRUST_CLOUDFLARE', () => {
  const r = req({ 'cf-ipcountry': 'DE', 'cf-ipcity': 'Berlin' });
  assert.deepEqual(geoFor(r, ''), { country: '', city: '', region: '' });
  assert.deepEqual(withConfig({ trustCloudflare: true }, () => geoFor(r, '')), { country: 'DE', city: 'Berlin', region: '' });
});

test('scans: visitor is a keyed hash and each IP is rate-limited per code', () => {
  run("INSERT INTO users(id,email,name,pass_hash,created_at) VALUES(1,'a@example.com','A','x',0)");
  run("INSERT INTO codes(id,user_id,slug,name,type,dynamic,fields,style,created_at,updated_at) VALUES(1,1,'abcdefg','t','url',1,'{}','{}',0,0)");
  run("INSERT INTO codes(id,user_id,slug,name,type,dynamic,fields,style,created_at,updated_at) VALUES(2,1,'hijklmn','t','url',1,'{}','{}',0,0)");
  const r = req({ 'user-agent': 'Mozilla/5.0 (iPhone) Mobile' });
  const rec = recordScan(r, '5.6.7.8', { id: 1 });
  assert.equal(rec.visitor, hmac('visitor|5.6.7.8|Mozilla/5.0 (iPhone) Mobile').slice(0, 16));
  assert.notEqual(rec.visitor, sha256('5.6.7.8|Mozilla/5.0 (iPhone) Mobile').slice(0, 16), 'not an unkeyed hash');
  for (let i = 1; i < SCAN_LIMIT.count + 5; i++) recordScan(r, '5.6.7.8', { id: 1 });
  assert.equal(get('SELECT COUNT(*) AS n FROM scans WHERE code_id = 1').n, SCAN_LIMIT.count);
  assert.ok(recordScan(r, '5.6.7.9', { id: 1 }), 'another IP still counts');
  assert.ok(recordScan(r, '5.6.7.8', { id: 2 }), 'the same IP on another code still counts');
});

test('domains: personal domains never verified expire after 7 days', () => {
  const old = Date.now() - UNVERIFIED_DOMAIN_TTL - 1000;
  run("INSERT INTO domains(user_id,host,token,verified,created_at) VALUES(1,'stale.example.com','t',0,?)", old);
  run("INSERT INTO domains(user_id,host,token,verified,created_at) VALUES(1,'fresh.example.com','t',0,?)", Date.now());
  run("INSERT INTO domains(user_id,host,token,verified,verified_at,created_at) VALUES(1,'ok.example.com','t',1,?,?)", old, old);
  run("INSERT INTO domains(user_id,host,token,verified,verified_at,created_at) VALUES(1,'unverified-by-admin.example.com','t',0,?,?)", old, old);
  run("INSERT INTO domains(user_id,host,token,verified,created_at) VALUES(NULL,'site.example.com','t',0,?)", old);
  cleanupOrphans();
  assert.deepEqual(all('SELECT host FROM domains ORDER BY host').map(d => d.host), ['fresh.example.com', 'ok.example.com', 'site.example.com', 'unverified-by-admin.example.com']);
});

test('render: bad format and too much data are client errors', () => {
  assert.throws(() => renderQR('hi', {}, { format: 'gif' }), e => e.status === 400);
  assert.throws(() => renderQR('x'.repeat(3000), { ecc: 'H' }, { format: 'svg' }), e => e.status === 400 && /Too much data/.test(e.message));
});

test('safeUrl returns an ASCII-only normalised link', () => {
  assert.equal(safeUrl('https://example.com/café'), 'https://example.com/caf%C3%A9');
  assert.equal(safeUrl('bücher.example/ä'), 'https://xn--bcher-kva.example/%C3%A4');
  assert.equal(safeUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
});
