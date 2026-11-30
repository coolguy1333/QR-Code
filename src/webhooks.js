import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import https from 'node:https';
import { all, run } from './db.js';
import { createHmac } from 'node:crypto';
import { bad } from './http.js';

const v4 = ip => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0);
const inV4 = (ip, base, bits) => Math.floor(v4(ip) / 2 ** (32 - bits)) === Math.floor(v4(base) / 2 ** (32 - bits));
const V4_BLOCKED = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
];

/** True for loopback, private, link-local, benchmark (198.18/15), NAT64 and other non-public addresses. */
export function privateAddr(ip) {
  if (isIP(ip) === 4) return V4_BLOCKED.some(([b, n]) => inV4(ip, b, n));
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || /^fe[89ab]/.test(v)
    || v.startsWith('::ffff:') || v.startsWith('64:ff9b:') || v.startsWith('2001:db8') || v.startsWith('ff');
}

/** Validate a webhook URL and resolve it; returns the URL and the public addresses it may be sent to. */
export async function checkWebhookUrl(u) {
  let url;
  try { url = new URL(u); } catch { throw bad('Enter a valid https:// URL.'); }
  if (url.protocol !== 'https:') throw bad('Webhook URLs must start with https://');
  if (url.username || url.password) throw bad('Webhook URLs cannot contain credentials.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addrs;
  if (isIP(host)) addrs = [{ address: host, family: isIP(host) }];
  else {
    try { addrs = await lookup(host, { all: true }); } catch { throw bad('That webhook host could not be resolved.'); }
  }
  if (!addrs.length || addrs.some(a => privateAddr(a.address))) throw bad('Webhook URLs must point to a public server.');
  return { url, addrs };
}

export async function assertPublicHttps(u) {
  return (await checkWebhookUrl(u)).url.toString();
}

/**
 * POST to the webhook, connecting only to the address that was just checked, so a DNS answer
 * that changes between the check and the connection (DNS rebinding) can't reach a private host.
 */
function post(url, addr, headers, body) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      protocol: 'https:', hostname: url.hostname.replace(/^\[|\]$/g, ''), port: url.port || 443, path: url.pathname + url.search, method: 'POST',
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      servername: isIP(url.hostname.replace(/^\[|\]$/g, '')) ? undefined : url.hostname,
      lookup: (_host, opts, cb) => (opts && opts.all ? cb(null, [addr]) : cb(null, addr.address, addr.family)),
      timeout: 6000,
    }, res => { res.resume(); resolve(res.statusCode); });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}

export { post };

export async function deliver(hook, event, payload) {
  const body = JSON.stringify({ event, data: payload, sentAt: new Date().toISOString() });
  let status = 'error';
  try {
    const { url, addrs } = await checkWebhookUrl(hook.url);
    status = String(await post(url, addrs[0], {
      'Content-Type': 'application/json', 'User-Agent': 'QR-Studio-Webhook/1', 'X-QR-Signature': `sha256=${hmacFor(hook.secret, body)}`, 'X-QR-Event': event,
    }, body));
  } catch (e) { status = String(e.message || 'error').slice(0, 60); }
  run('UPDATE webhooks SET last_status = ?, last_at = ? WHERE id = ?', status, Date.now(), hook.id);
  return status;
}

const hmacFor = (secret, body) => createHmac('sha256', secret).update(body).digest('hex');

export function fireWebhooks(userId, event, payload) {
  const hooks = all("SELECT * FROM webhooks WHERE user_id = ? AND active = 1", userId).filter(h => h.events.split(',').includes(event));
  for (const h of hooks) deliver(h, event, payload).catch(() => {});
}
