import assert from 'node:assert/strict';
import test from 'node:test';
import { ESLint, Linter } from 'eslint';
import { editInTheMiddle, screenWait } from './eslint/test-waits.mjs';

const found = (code) => new Linter().verify(code, [{
  plugins: { waits: { rules: { 'screen-wait': screenWait, 'edit-in-the-middle': editInTheMiddle } } },
  rules: { 'waits/screen-wait': 'error', 'waits/edit-in-the-middle': 'error' },
}]).map(({ messageId }) => messageId);

test('a test waits for the screen, not for the cache alone', () => {
  assert.deepEqual(found('waitFor(() => client.isFetching() === 0, "the reads")'), ['cache']);
  assert.deepEqual(found('waitFor(() => client.isFetching() === 0 || null, "the reads")'), ['cache']);
  assert.deepEqual(found('waitFor(() => client.isFetching() === 0 && client.isMutating() === 0, "the reads")'), ['cache']);
  assert.deepEqual(found('waitFor(() => { return client.isFetching() === 0; }, "the reads")'), ['cache']);
  assert.deepEqual(found('waitFor(() => client.isFetching() === 0 && seen.address === listed, "the signer")'), []);
  assert.deepEqual(found('waitFor(() => client.isFetching() > 0, "a read is out")'), []);
});

test('a test changes the middle of an encoded text', () => {
  assert.deepEqual(found('open(`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`)'), ['last']);
  assert.deepEqual(found('open(token.slice(0, -1) + (token.endsWith("A") ? "B" : "A"))'), ['last']);
  assert.deepEqual(found('open(`${token.slice(0, 9)}${token[9] === "A" ? "B" : "A"}${token.slice(10)}`)'), []);
  assert.deepEqual(found('open(token.slice(0, -1))'), []);
  assert.deepEqual(found('open(`${path.slice(0, -1)}/${phone ? "small" : "large"}`)'), []);
  assert.deepEqual(found('open(`${path.slice(0, -1)}${phone ? "s" : "l"}`)'), []);
  assert.deepEqual(found('open(token.slice(0, end - 1) + (isLong ? "A" : "B"))'), []);
});

test('both rules read every test and nothing else', async () => {
  const eslint = new ESLint();
  const on = async (file) => {
    const { rules } = await eslint.calculateConfigForFile(file);
    return ['screen-wait', 'edit-in-the-middle'].filter((rule) => rules[`blast-tests/${rule}`]?.[0] === 2);
  };
  for (const file of ['apps/web/src/a.test.tsx', 'apps/web/src/a.test.ts', 'packages/server/src/a.integration.test.ts', 'apps/web/e2e/home/a.spec.ts']) {
    assert.deepEqual(await on(file), ['screen-wait', 'edit-in-the-middle'], file);
  }
  assert.deepEqual(await on('apps/web/src/a.tsx'), []);
});
