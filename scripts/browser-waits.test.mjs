import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import { knownNetwork, olderSafari, watchedRef } from './eslint/browser-waits.mjs';

const found = (code) => new Linter().verify(code, [{
  files: ['**/*.ts'],
  plugins: { waits: { rules: { 'watched-ref': watchedRef, 'known-network': knownNetwork, 'older-safari': olderSafari } } },
  rules: { 'waits/watched-ref': 'error', 'waits/known-network': 'error', 'waits/older-safari': 'error' },
}], { filename: 'apps/web/src/components/use-seen.ts' }).map(({ messageId }) => messageId);

test('a hook watches the element it is given, not the one that was there first', () => {
  const hook = (watch) => `function useSeen() { useEffect(() => { ${watch} }, []); }`;
  assert.deepEqual(found(hook('observer.observe(ref.current)')), ['late']);
  assert.deepEqual(found('const useSeen = () => { useEffect(() => observer.observe(ref.current)); }'), ['late']);
  assert.deepEqual(found(hook('const element = ref.current; if (element) observer.observe(element)')), ['late']);
  assert.deepEqual(found('function useSeen() { const [element, setElement] = useState(null); useEffect(() => observer.observe(element)); }'), []);
  // A component draws the element itself.
  assert.deepEqual(found('function Panel() { useEffect(() => observer.observe(ref.current), []); }'), []);
});

test('a provider is told its chain', () => {
  assert.deepEqual(found('new BrowserProvider(wallet)'), ['network']);
  assert.deepEqual(found('new JsonRpcProvider(url, 1, { staticNetwork: false })'), ['network']);
  assert.deepEqual(found('new ethers.JsonRpcProvider(url, { staticNetwork: true })'), ['network']);
  assert.deepEqual(found('new BrowserProvider(wallet, undefined, { staticNetwork: true })'), ['network']);
  assert.deepEqual(found('new BrowserProvider(wallet, chain, { staticNetwork: true })'), []);
});

test('a provider requires a chain and an effective static network option', () => {
  for (const chain of ['null', 'undefined', 'void 0']) {
    assert.deepEqual(found(`new BrowserProvider(wallet, ${chain}, { staticNetwork: true })`), ['network'], chain);
  }
  for (const options of ['staticNetwork', 'staticNetwork: undefined', 'staticNetwork: null', 'staticNetwork: true, ...options', 'staticNetwork: true, staticNetwork: false']) {
    assert.deepEqual(found(`new BrowserProvider(wallet, chain, { ${options} })`), ['network'], options);
  }
  assert.deepEqual(found('new BrowserProvider(wallet, chain, { ...options, "staticNetwork": true, polling: true })'), []);
});

test('a page never needs AbortSignal.any', () => {
  assert.deepEqual(found('fetch(url, { signal: AbortSignal.any([left, late]) })'), ['any']);
  assert.deepEqual(found('typeof AbortSignal["any"]'), ['any']);
  assert.deepEqual(found('fetch(url, { signal: anyAbort([left, AbortSignal.timeout(5)]).signal })'), []);
});
