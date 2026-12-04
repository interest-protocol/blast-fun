import assert from 'node:assert/strict';
import test from 'node:test';
import ledger from './eslint/asset-identity-legacy.json' with { type: 'json' };
import { identityConstants, sourceFiles, violations } from './eslint/asset-identity.mjs';

const allowed = { names: ledger.quoteAndProtocol, symbols: ledger.quoteSymbols };

test('no branch is decided by one asset’s identity', () => {
  const exempt = [...ledger.comparisons, ...ledger.quoteSchemas];
  const unledgered = violations(allowed).filter((hit) => !exempt.includes(hit));
  assert.equal(unledgered.length, 0,
    'a branch keyed to one asset. Fix the shared path so the fix reaches every asset and\n'
    + 'works for new ones from their existing data:\n  ' + unledgered.join('\n  '));
});

test('the lint reads real files, so it cannot pass by scanning nothing', () => {
  const files = sourceFiles();
  assert.ok(files.length > 1000, `only ${files.length} source files found; the pathspec is wrong`);
  assert.ok(files.includes('apps/web/src/modules/launchpad-coin/share.ts'));
  // apps/workers and apps/backend-api are in scope too, not just the web app.
  assert.ok(files.some((file) => file.startsWith('apps/workers/')), 'workers are not scanned');
  assert.ok(files.some((file) => file.startsWith('apps/backend-api/')), 'backend-api is not scanned');
});

test('it resolves constants, which is how this codebase writes an identity branch', () => {
  const constants = identityConstants();
  for (const name of ['SUI_COIN_TYPE', 'USDC_COIN_TYPE', 'TEST_SUI_COIN_TYPES']) {
    assert.ok(constants.has(name), `${name} was not recognised as an identity constant`);
  }
  // A local bound to the result of a call is not an identity constant.
  assert.ok(!constants.has('lpType'), 'a lowercase local leaked into the constant set');
});

test('no single-asset special case is left to exempt', () => {
  // JOEY's bespoke X share card was the last one. If this list grows, the fix belongs in
  // the shared path, not here.
  assert.deepEqual(ledger.comparisons, []);
});

test('every ledger entry still applies, and the lists only shrink', () => {
  for (const key of ['quoteAndProtocol', 'quoteSymbols', 'quoteSchemas', 'comparisons']) {
    assert.deepEqual(ledger[key], [...ledger[key]].sort(), `keep ${key} sorted`);
    assert.equal(new Set(ledger[key]).size, ledger[key].length, `no duplicates in ${key}`);
  }
  const constants = identityConstants();
  for (const name of ledger.quoteAndProtocol) {
    assert.ok(constants.has(name), `${name} is gone: remove it from quoteAndProtocol`);
  }
  const current = new Set(violations({ names: [], symbols: [] }).map((hit) => hit.split(' ')[0]));
  for (const [key, entries] of [['comparisons', ledger.comparisons],
    ['quoteSchemas', ledger.quoteSchemas]]) {
    for (const entry of entries) {
      assert.ok(current.has(entry.split(' ')[0]),
        `${entry} no longer matches: remove it from ${key}`);
    }
  }
});
