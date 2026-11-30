# QR Studio

A free, self-hosted QR code site: generator, dynamic codes with analytics, bulk tools, API, scanner, and a full admin console with user management. It is a single Node.js app (no tiers, no paywalls) built to run on [WebManager](https://github.com/coolguy1333/WebManager) app hosting.

## Features

| Area | What you get |
|---|---|
| **Types** | URL, text, email, phone, SMS, vCard, Wi-Fi, location, calendar event, app-store link (smart iOS/Android redirect), social media, payment (PayPal.Me, crypto, any link), PDF/file, landing page, link-in-bio page |
| **Static** | Content lives inside the code. No account needed. |
| **Dynamic** | Short link (`/abc1234`); change the destination after printing, expiry date, password, pause, custom slug, custom short domains |
| **Design** | Solid/linear/radial gradients for foreground and background, transparent background, 9 data-dot shapes, 5×5 eye shapes + eye colors, logo (with dot clearing), 5 frames with call-to-action text, L/M/Q/H error correction, margin control, brand templates |
| **Output** | PNG, JPG, SVG, PDF and EPS (PDF/EPS are true vector), 64–4096 px, print size in mm, copy to clipboard, live scan test with readability advice |
| **Analytics** | Scans, unique visitors, day/hour charts, country (and city behind a geo proxy), device, OS, browser, referrer, recent scans |
| **Organize** | Folders, campaigns (aggregate stats), multi-select actions, ZIP download |
| **Bulk** | Paste/upload CSV, column mapping, validation preview, up to 500 codes per run, ZIP of PNG/SVG/JPG/PDF/EPS |
| **API** | REST API with keys (`/api/v1`), public image URL (`/api/render`), signed scan webhooks (works with Zapier/Make/n8n; Canva via SVG/PNG or image URL) |
| **Scanner** | Camera or image upload, runs entirely in the browser |
| **Admin** | Overview, users (approve, suspend, roles, per-user limits, password reset, sign-out-everywhere, delete), all codes (block/delete), abuse reports, site-wide domains, settings (registration mode, limits, announcement, blocked destination hosts, retention), audit log |

**First run:** when there is no account yet, the server prints a one-time **setup code** in its log (also saved as `setup-code` in the data folder). Open the site, choose **Create account** and enter the code: that account becomes the administrator. Emails listed in `ADMIN_EMAILS` also become administrators when they register. Public sign-up is **closed by default**: visitors can use the generator and scanner without an account, only the admin signs in (and adds other users, or opens registration, in **Admin**).

## Deploy on WebManager

1. Enable app hosting on the server (`sudo bash deploy/debian/enable-apps.sh` in WebManager) and make sure you have a deployment domain.
2. In WebManager add this repository under **Sources**, choose the folder, and click **Deploy as an app**.
3. Optionally set `SITE_NAME` and `ADMIN_EMAILS` on the **Variables** page.
4. Copy the setup code from the app's log, open the app's address and create your account with it: you are the administrator.

Data (SQLite database, uploaded files, signing key) lives in `/data`, which WebManager backs up before each restart.

**Custom short domains:** add the hostname as a domain alias of the app in WebManager, then add it under **Admin → Domains** (site-wide) or let users add their own (TXT-record verified). On those hostnames only short links resolve; the dashboard and API stay on the main address.

**Location analytics:** country is resolved from the visitor IP with a bundled database. Behind Cloudflare, set `TRUST_CLOUDFLARE=true` to use Cloudflare's country (and city, with "Add visitor location headers") and `CF-Connecting-IP`; leave it off otherwise, since anyone can send those headers.

**Unverified custom domains** that users add are removed after 7 days if their TXT record was never verified.

## Run with Docker

```bash
docker build -t qr-studio .
docker run -d --name qr-studio -p 8080:8080 -v qr-data:/data \
  -e PUBLIC_URL=https://qr.example.com qr-studio
docker logs qr-studio        # shows the first-run setup code
```

Or with Docker Compose (see [`docker-compose.yml`](docker-compose.yml)):

```bash
docker compose up -d --build
docker compose logs qr-studio   # setup code
```

Put a reverse proxy with HTTPS (Caddy, Nginx, Traefik…) in front and set `PUBLIC_URL` to the public address, plus `TRUST_PROXY=true` so client IPs come from the proxy. All data lives in the `/data` volume: back it up.

## Run locally

```bash
npm install
npm start          # http://localhost:8080, data in ./data
npm test
```

Requires Node ≥ 22.13 (uses the built-in `node:sqlite`). Server-side PNG/JPG rendering uses `@resvg/resvg-js` (optional; the API falls back to SVG/PDF/EPS if unavailable).

| Variable | Default | Meaning |
|---|---|---|
| `PORT` / `HOST` | `8080` / `0.0.0.0` | Listen address |
| `DATA_DIR` | `./data` | Persistent storage |
| `PUBLIC_URL` | derived | Public base URL used inside dynamic QR codes |
| `TRUST_PROXY` | `false` | Trust `X-Real-IP` / `X-Forwarded-*` (set by WebManager) |
| `TRUST_PROXY_HOPS` | `0` | With `TRUST_PROXY`: number of proxies that append to `X-Forwarded-For`; the client IP is taken that many entries from the right. `0` uses `X-Real-IP`, then the left-most entry |
| `TRUST_CLOUDFLARE` | `false` | Trust `CF-Connecting-IP` and Cloudflare location headers. Only when all traffic comes through Cloudflare |
| `SITE_NAME` | `QR Studio` | Default site name |
| `ADMIN_EMAILS` | – | Emails that become admin on registration |

## Security notes

- Passwords: scrypt. Sessions: random tokens stored hashed, `HttpOnly; SameSite=Lax`. State-changing requests need a same-origin `X-Requested-With` header (API keys use `Authorization: Bearer`).
- Strict CSP (no inline scripts), user text is always escaped, only `http(s)`/`mailto`/`tel` links are accepted.
- Webhooks only call public `https` hosts (private/loopback ranges are refused).
- Scan IPs are stored only as a keyed (HMAC) hash; bots are not counted, and one IP can add at most 10 scans per code every 10 minutes.
- The first administrator can only be created with the setup code from the server log.
- Webhooks connect to the exact address that passed the public-IP check (no DNS rebinding).
- Hosted files are served with `nosniff`; only PDFs and images render inline.

## API quick start

```bash
curl -X POST $URL/api/v1/codes -H "Authorization: Bearer qrs_…" -H "Content-Type: application/json" \
  -d '{"type":"url","dynamic":true,"name":"Menu","fields":{"url":"https://example.com/menu"}}'
curl -o qr.png "$URL/api/render?data=https://example.com&format=png&size=512&dots=rounded&fg=4f46e5"
```

Full reference is shown in the app under **API & integrations**.

## Releases

Versions (`vMAJOR.MINOR.PATCH`) and GitHub releases are made automatically by [release-please](https://github.com/googleapis/release-please):

- Start every commit message and PR title with `fix:` (patch) or `feat:` (minor); use `feat!:` or a `BREAKING CHANGE:` footer for breaking changes. `docs:`, `chore:`, `ci:`, `test:`, `refactor:`, `perf:` and `build:` don't trigger a release. CI checks this on every PR.
- Merge PRs with a **merge commit** (not squash), so every commit on the branch reaches `main` as written.
- release-please keeps one open release PR with the next version and changelog. Merge it when you want to ship: it bumps `package.json`, tags `vX.Y.Z` and publishes the release.
