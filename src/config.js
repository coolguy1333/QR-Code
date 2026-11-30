import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const env = process.env;
const bool = (v, d) => (v == null || v === '' ? d : /^(1|true|yes|on)$/i.test(v));

export const config = {
  port: Number(env.PORT) || 8080,
  host: env.HOST || '0.0.0.0',
  dataDir: resolve(env.DATA_DIR || './data'),
  publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
  trustProxy: bool(env.TRUST_PROXY, false),
  // How many proxies in front of the app append to X-Forwarded-For. 0 (default) keeps the
  // original behavior: X-Real-IP, else the left-most X-Forwarded-For entry.
  trustProxyHops: Math.max(0, Math.min(10, Math.floor(Number(env.TRUST_PROXY_HOPS) || 0))),
  // Trust Cloudflare's CF-Connecting-IP and CF-IPCountry/CF-IPCity headers. Only enable this
  // when every request reaches the app through Cloudflare, otherwise clients can forge them.
  trustCloudflare: bool(env.TRUST_CLOUDFLARE, false),
  siteName: (env.SITE_NAME || 'QR Studio').slice(0, 60),
  adminEmails: (env.ADMIN_EMAILS || '').split(/[\s,;]+/).map(s => s.trim().toLowerCase()).filter(Boolean),
  maxUploadBytes: 15 * 1024 * 1024,
  maxJsonBytes: 3 * 1024 * 1024,
};

mkdirSync(config.dataDir, { recursive: true });
mkdirSync(resolve(config.dataDir, 'files'), { recursive: true });
