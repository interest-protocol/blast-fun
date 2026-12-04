import assert from 'node:assert/strict';
import test from 'node:test';
import ledger from './eslint/asset-identity-legacy.json' with { type: 'json' };
import { identityConstants, identityDeclarations, identityHit, sourceFiles, violations } from './eslint/asset-identity.mjs';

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

test('a branch must test the identity, not merely mention it', () => {
  const names = ['SPECIAL_COIN_TYPE'];
  const hit = (line, symbols = []) => identityHit(line, names, symbols);

  // Real branches, which must keep being caught.
  assert.ok(hit('if (coinType === SPECIAL_COIN_TYPE) boost();'));
  assert.ok(hit('if (SPECIAL_COIN_TYPE === coinType) boost();'));
  assert.ok(hit('if (list.includes(SPECIAL_COIN_TYPE)) boost();'));
  assert.ok(hit('if (coin.symbol === "WIF") boost();'));
  assert.ok(hit('if ("WIF" === coin.symbol) boost();'));
  // A comparison a formatter wrapped: violations() joins the pair before this runs.
  assert.ok(hit('if (coin.symbol === "WIF") boost();'), 'the joined window must still match');

  // Not identity branches. Each of these failed the check before.
  assert.equal(hit('const symbol = status === "READY" ? coin.symbol : "";'), null,
    'a status comparison beside a symbol field is not a symbol branch');
  assert.equal(hit('const selected = enabled === true ? SPECIAL_COIN_TYPE : otherType;'), null,
    'the constant must be an operand, not just present on the line');
  assert.equal(hit('const label = status === "READY" ? "Ready" : "Waiting";'), null);
  // An approved quote symbol stays allowed.
  assert.equal(hit('if (coin.symbol === "SUI") price();', ['SUI']), null);
});

test('no single-asset special case is left to exempt', () => {
  // JOEY's bespoke X share card was the last one. If this list grows, the fix belongs in
  // the shared path, not here.
  assert.deepEqual(ledger.comparisons, []);
});

test('the quote-symbol exception stays the venue\u2019s own quote assets', () => {
  // Sorting and uniqueness alone would let "WIF" in, and then a branch on WIF passes.
  const APPROVED = ['SUI', 'TEST_SUI', 'TSUI', 'USDC'];
  for (const symbol of ledger.quoteSymbols) {
    assert.ok(APPROVED.includes(symbol),
      `${symbol} is not a quote asset: a branch on it belongs in the shared path`);
  }
  assert.ok(ledger.quoteSymbols.length <= APPROVED.length,
    'the quote-symbol list only shrinks');
});

test('an exemption covers only the declarations it was granted for', () => {
  // The exemption is granted to a name. `COIN_TYPE` is generic and declared in more than
  // one place, so without this a new file could declare `const COIN_TYPE = "0x…"` and
  // branch on it under cover of the exemption. The declaring files are pinned, so a new
  // one fails here by name instead of passing silently.
  const declared = identityDeclarations();
  const unexpected = [];
  for (const [name, files] of Object.entries(ledger.quoteDeclarations)) {
    for (const file of declared.get(name) ?? []) {
      if (!files.includes(file)) unexpected.push(`${file} declares ${name}`);
    }
  }
  assert.deepEqual(unexpected, [],
    'a new declaration of an exempt name. If it holds a quote asset, add the file to\n'
    + 'quoteDeclarations and say why; if it special-cases one asset, fix the shared path:\n  '
    + unexpected.join('\n  '));

  for (const name of Object.keys(ledger.quoteDeclarations)) {
    assert.ok(ledger.quoteAndProtocol.includes(name), `${name} is pinned but not exempt`);
  }
  for (const name of ledger.quoteAndProtocol) {
    assert.ok(Object.hasOwn(ledger.quoteDeclarations, name),
      `${name} is exempt with no pinned declaration; add it to quoteDeclarations`);
  }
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
