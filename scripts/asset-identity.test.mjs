import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import legacy from './eslint/asset-identity-legacy.json' with { type: 'json' };

// The workspace rule: fix the shared code path, never hard-code an asset ID, symbol or
// address to special-case the asset somebody reported. A coin's identity may be read and
// passed around; it may not decide a branch. The venue's own quote assets are the one
// exception, because their artwork and precision really are bespoke.
const ID = '0x[0-9a-fA-F]{20,}';
const QUOTE = `(?:"|')`;
// Either operand order: `coinType === "0x..."` and `"0x..." === coinType`.
const ID_BRANCH = new RegExp(
  `[=!]==?\\s*${QUOTE}${ID}`
  + `|(?:includes|startsWith|endsWith|match)\\(\\s*${QUOTE}${ID}`
  + `|${QUOTE}${ID}[^"']*${QUOTE}\\s*[=!]==?`,
);
// Either operand order again, for `coin.symbol === "WIF"` and `"WIF" === coin.symbol`.
const SYMBOL_BRANCH =
  /\b(?:symbol|ticker)\b[^\n;]{0,40}?[=!]==?\s*(?:"|')([A-Z][A-Z0-9]{1,9})(?:"|')|(?:"|')([A-Z][A-Z0-9]{1,9})(?:"|')\s*[=!]==?[^\n;]{0,40}?\b(?:symbol|ticker)\b/g;
// The only symbols that may ever decide a branch. The ledger picks from this set; it
// cannot add to it, so the exception cannot grow into a parking space for any coin.
const VENUE_QUOTE_ASSETS = ['SUI', 'TSUI', 'USDC'];

const symbolsIn = (line) => [...line.matchAll(SYMBOL_BRANCH)].map(([, a, b]) => a ?? b);

const files = execFileSync('git', [
  'ls-files', 'apps/web/src/**/*.ts', 'apps/web/src/**/*.tsx',
  'packages/core/src/**/*.ts', 'packages/server/src/**/*.ts',
], { encoding: 'utf8' }).split('\n')
  .filter((file) => file && !/\.test\.tsx?$|\.test\.ts$|fixtures?\//.test(file));

const lines = (file) => readFileSync(file, 'utf8').split('\n');

test('no branch turns on a hard-coded coin id or type tag', () => {
  const offences = [];
  for (const file of files) {
    lines(file).forEach((line, index) => {
      const entry = `${file}:${index + 1}`;
      if (ID_BRANCH.test(line) && !legacy.comparisons.includes(entry)) {
        offences.push(`${entry}: ${line.trim().slice(0, 100)}`);
      }
    });
  }
  assert.deepEqual(offences, [],
    `a coin id decides a branch; fix the shared path instead:\n  ${offences.join('\n  ')}`);
});

test('no branch turns on a coin symbol except the venue quote assets', () => {
  const offences = [];
  for (const file of files) {
    lines(file).forEach((line, index) => {
      for (const symbol of symbolsIn(line)) {
        if (!legacy.quoteSymbols.includes(symbol)) offences.push(`${file}:${index + 1}: ${symbol}`);
      }
    });
  }
  assert.deepEqual(offences, [],
    `a coin symbol decides a branch; fix the shared path instead:\n  ${offences.join('\n  ')}`);
});

test('this check can see a violation when there is one, in either operand order', () => {
  const id = '0x'.concat('a'.repeat(40));
  assert.ok(ID_BRANCH.test(`if (coinType === "${id}::blast::COIN") return special;`));
  assert.ok(ID_BRANCH.test(`if ("${id}::blast::COIN" === coinType) return special;`));
  assert.ok(ID_BRANCH.test(`if (coinType.startsWith("${id}")) return special;`));
  assert.ok(!ID_BRANCH.test('if (coinType === quote.coinType) return special;'));
  assert.deepEqual(symbolsIn('if (coin.symbol === "WIF") boost();'), ['WIF']);
  assert.deepEqual(symbolsIn('if ("WIF" === coin.symbol) boost();'), ['WIF']);
  assert.deepEqual(symbolsIn('const tag = `${pkg}::${module}::${name}`;'), []);
});

test('the quote-asset exception cannot grow, and the ledger only shrinks', () => {
  for (const symbol of legacy.quoteSymbols) {
    assert.ok(VENUE_QUOTE_ASSETS.includes(symbol),
      `${symbol} is not a venue quote asset: a coin symbol may not decide a branch`);
  }
  assert.deepEqual(legacy.quoteSymbols, [...legacy.quoteSymbols].sort(), 'keep quoteSymbols sorted');
  assert.deepEqual(legacy.comparisons, [...legacy.comparisons].sort(), 'keep comparisons sorted');
  // An exemption whose line no longer branches on an id must go, or the ledger drifts
  // into permitting whatever that line becomes next.
  for (const entry of legacy.comparisons) {
    const file = entry.slice(0, entry.lastIndexOf(':'));
    const index = Number(entry.slice(entry.lastIndexOf(':') + 1));
    const line = lines(file)[index - 1] ?? '';
    assert.ok(ID_BRANCH.test(line),
      `${entry} no longer branches on a coin id: remove it from asset-identity-legacy.json`);
  }
});
