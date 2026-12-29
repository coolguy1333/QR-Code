import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url)));
const root = lock.packages[''];

test('package-lock.json root matches package.json', () => {
  assert.equal(root.name, pkg.name);
  assert.equal(root.version, pkg.version);
  assert.equal(root.license, pkg.license);
  assert.deepEqual(root.dependencies || {}, pkg.dependencies || {});
  assert.deepEqual(root.optionalDependencies || {}, pkg.optionalDependencies || {});
});

test('webmanager.json lists no variables WebManager sets itself', () => {
  const wm = JSON.parse(readFileSync(new URL('../webmanager.json', import.meta.url)));
  const reserved = ['PORT', 'HOST', 'DATA_DIR', 'PUBLIC_URL', 'TRUST_PROXY', 'WEBMANAGER_APP_ID'];
  for (const e of wm.env || []) assert.ok(!reserved.includes(e.name), `${e.name} must not be listed`);
  // ADMIN_EMAILS made anyone who signed up with a listed address an admin (sign-up never checks the email).
  assert.ok(!(wm.env || []).some(e => e.name === 'ADMIN_EMAILS'), 'ADMIN_EMAILS must not come back');
});
