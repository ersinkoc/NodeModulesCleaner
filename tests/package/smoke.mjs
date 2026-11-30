// ESM consumers get named exports from the CommonJS build.
import assert from 'node:assert/strict';
import { Scanner, scanner, Cleaner, cleaner, deletionBlockedReason } from '@oxog/nmc';
import cjs from '@oxog/nmc';

assert.ok(scanner instanceof Scanner);
assert.ok(cleaner instanceof Cleaner);
assert.equal(cjs.scanner, scanner, 'ESM and CJS share one module instance');
assert.match(deletionBlockedReason('/'), /root/);
console.log('smoke.mjs ok');
