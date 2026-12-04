import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import legacy from './eslint/asset-identity-legacy.json' with { type: 'json' };

// The workspace rule: fix the shared code path, never hard-code an asset ID, symbol or
// address to special-case the asset somebody reported. A coin's identity may be read and
// passed around; it may not decide a branch. The venue's own quote assets are the one
// exception, because their artwork and precision really are bespoke.
const ID_BRANCH =
  /(?:[=!]==?\s*(?:"|')0x[0-9a-fA-F]{20,}|(?:includes|startsWith|endsWith|match)\(\s*(?:"|')0x[0-9a-fA-F]{20,})/;
const SYMBOL_BRANCH = /\b(?:symbol|ticker)\b[^\n;]{0,40}?[=!]==?\s*(?:"|')([A-Z][A-Z0-9]{1,9})(?:"|')/g;

const files = execFileSync('git', [
  'ls-files', 'apps/web/src/**/*.ts', 'apps/web/src/**/*.tsx',
  'packages/core/src/**/*.ts', 'packages/server/src/**/*.ts',
], { encoding: 'utf8' }).split('\n')
  .filter((file) => file && !/\.test\.tsx?$|\.test\.ts$|fixtures?\//.test(file));

test('no branch turns on a hard-coded coin id or type tag', () => {
  const offences = [];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    source.split('\n').forEach((line, index) => {
      if (!ID_BRANCH.test(line)) return;
      const entry = `${file}:${index + 1}`;
      if (!legacy.comparisons.includes(entry)) offences.push(`${entry}: ${line.trim().slice(0, 100)}`);
    });
  }
  assert.deepEqual(offences, [],
    `a coin id decides a branch; fix the shared path instead:\n  ${offences.join('\n  ')}`);
});

test('no branch turns on a coin symbol except the venue quote assets', () => {
  const offences = [];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    source.split('\n').forEach((line, index) => {
      for (const [, symbol] of line.matchAll(SYMBOL_BRANCH)) {
        if (legacy.quoteSymbols.includes(symbol)) continue;
        offences.push(`${file}:${index + 1}: ${symbol}`);
      }
    });
  }
  assert.deepEqual(offences, [],
    `a coin symbol decides a branch; fix the shared path instead:\n  ${offences.join('\n  ')}`);
});

test('this check can see a violation when there is one', () => {
  const id = '0x'.concat('a'.repeat(40));
  assert.ok(ID_BRANCH.test(`if (coinType === "${id}::blast::COIN") return special;`));
  assert.ok(ID_BRANCH.test(`if (coinType.startsWith("${id}")) return special;`));
  assert.ok(!ID_BRANCH.test('if (coinType === quote.coinType) return special;'));
  assert.deepEqual([...'if (coin.symbol === "WIF") boost();'.matchAll(SYMBOL_BRANCH)].map(([, s]) => s), ['WIF']);
  assert.deepEqual([...'const tag = `${pkg}::${module}::${name}`;'.matchAll(SYMBOL_BRANCH)].map(([, s]) => s), []);
});

test('the quote-asset exception stays small and the ledger only shrinks', () => {
  assert.ok(legacy.quoteSymbols.length <= 3, 'the quote-asset exception is not a parking space');
  assert.deepEqual(legacy.quoteSymbols, [...legacy.quoteSymbols].sort(), 'keep quoteSymbols sorted');
  assert.deepEqual(legacy.comparisons, [...legacy.comparisons].sort(), 'keep comparisons sorted');
});
