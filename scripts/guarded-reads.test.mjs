import assert from 'node:assert/strict';
import test from 'node:test';
import tsParser from '@typescript-eslint/parser';
import { ESLint, Linter } from 'eslint';
import { guardedReads } from './eslint/guarded-reads.mjs';

const lint = (code) => new Linter().verify(code, [{
  files: ['**/*.ts'],
  languageOptions: { parser: tsParser, sourceType: 'module' },
  plugins: { data: { rules: { reads: guardedReads } } },
  rules: { 'data/reads': 'error' },
}], 'a.ts').map(({ message }) => message);

test('a statement the database guard refuses is reported where it is written', () => {
  assert.equal(lint('db.read("WITH a AS (SELECT 1) SELECT * FROM a");').length, 1);
  assert.equal(lint('db.read(`UPDATE coins SET name = $1`, [name]);').length, 1);
  assert.equal(lint('const SQL = `WITH a AS (${inner}) SELECT * FROM a`; social.read<Row>(SQL, []);').length, 1);
  assert.equal(lint('batchedRead(pool, "names", "DELETE FROM coins");').length, 1);
  assert.equal(lint('const SQL = "SELECT 1; SELECT 2" as const; tx.read(throughViews(SQL));').length, 1);
});

test('a read the guard accepts, a text from elsewhere and another kind of read are left alone', () => {
  assert.deepEqual(lint('db.read("SELECT * FROM (WITH a AS (SELECT 1) SELECT * FROM a) rows");'), []);
  assert.deepEqual(lint('import { SQL } from "./sql.ts"; db.read(SQL); db.read(`${SQL} LIMIT 1`);'), []);
  assert.deepEqual(lint('cache.read("coins"); reader.read(); db.write("UPDATE coins SET name = 1");'), []);
});

test('the rule is on for every server package', async () => {
  const eslint = new ESLint();
  for (const file of ['packages/core/src/x.ts', 'packages/server/src/x.ts', 'apps/workers/src/x.ts', 'apps/backend-api/src/x.ts']) {
    const { rules } = await eslint.calculateConfigForFile(file);
    assert.deepEqual(rules['blast-data/guarded-reads'], [2], file);
  }
});
