import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import { knownNetwork, watchedRef } from './eslint/browser-waits.mjs';

const found = (code) => new Linter().verify(code, [{
  files: ['**/*.ts'],
  plugins: { waits: { rules: { 'watched-ref': watchedRef, 'known-network': knownNetwork } } },
  rules: { 'waits/watched-ref': 'error', 'waits/known-network': 'error' },
}], { filename: 'apps/web/src/components/use-seen.ts' }).map(({ messageId }) => messageId);

test('a hook watches the element it is given, not the one that was there first', () => {
  const hook = (watch) => `function useSeen() { useEffect(() => { ${watch} }, []); }`;
  assert.deepEqual(found(hook('observer.observe(ref.current)')), ['late']);
  assert.deepEqual(found('const useSeen = () => { useEffect(() => observer.observe(ref.current)); }'), ['late']);
  assert.deepEqual(found(hook('observer.observe(element)')), []);
  // A component draws the element itself.
  assert.deepEqual(found('function Panel() { useEffect(() => observer.observe(ref.current), []); }'), []);
});

test('a provider is told its chain', () => {
  assert.deepEqual(found('new BrowserProvider(wallet)'), ['network']);
  assert.deepEqual(found('new JsonRpcProvider(url, 1, { staticNetwork: false })'), ['network']);
  assert.deepEqual(found('new BrowserProvider(wallet, chain, { staticNetwork: true })'), []);
});
