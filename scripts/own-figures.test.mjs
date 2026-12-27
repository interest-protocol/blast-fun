import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import { ownFigures } from './eslint/own-figures.mjs';

const found = (code, filename = 'apps/web/src/components/NewFeature.tsx') => new Linter().verify(code, [{
  files: ['**/*.ts', '**/*.tsx'],
  plugins: { 'blast-ui': { rules: { 'own-figures': ownFigures } } },
  rules: { 'blast-ui/own-figures': 'error' },
}], { filename }).map(({ messageId }) => messageId);

test('a page writes no figure of its own', () => {
  for (const code of [
    'x.toFixed(2)',
    'new Intl.NumberFormat("en-US").format(x)',
    'x.toLocaleString("en-US", { maximumFractionDigits: 2 })',
  ]) assert.deepEqual(found(code), ['figure'], code);
});

test('dates, whole counts and the shared writers stay', () => {
  for (const code of ['when.toLocaleString("en-US", { month: "short" })', 'count.toLocaleString("en-US")', 'new Intl.DateTimeFormat("en-US")']) {
    assert.deepEqual(found(code), [], code);
  }
  assert.deepEqual(found('x.toFixed(2)', 'apps/web/src/lib/market-format.ts'), []);
});
