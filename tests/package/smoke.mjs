// ESM consumers get named exports and, as with the 1.x CommonJS-only build, a default
// export that holds the same API.
import assert from 'node:assert/strict';
import { Scanner, scanner, Cleaner, cleaner, deletionBlockedReason } from '@oxog/nmc';
import cjs from '@oxog/nmc';
import { createRequire } from 'node:module';

// require() gets the CommonJS build with the same named exports (no default, as in 1.x).
const required = createRequire(import.meta.url)('@oxog/nmc');
assert.deepEqual(Object.keys(required).sort(), Object.keys(cjs).sort());
assert.equal(required.default, undefined);

assert.ok(scanner instanceof Scanner);
assert.ok(cleaner instanceof Cleaner);
assert.equal(cjs.scanner, scanner, 'the default export is the same API object');
assert.match(deletionBlockedReason('/'), /root/);
console.log('smoke.mjs ok');
