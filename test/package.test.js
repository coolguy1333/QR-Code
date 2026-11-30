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
