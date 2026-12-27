import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { commandFor, unitTests } from './steady-tests.mjs';

test('it takes the changed unit tests and leaves the ones with a lane of their own', () => {
  assert.deepEqual(unitTests([
    'apps/web/src/a.test.tsx', 'packages/core/test/b.test.ts', 'packages/core/src/b.ts',
    'packages/server/src/c.integration.test.ts', 'apps/web/e2e/home/d.spec.ts', 'scripts/e.test.mjs',
  ]), { 'apps/web': ['src/a.test.tsx'], 'packages/core': ['test/b.test.ts'] });
});

test('each workspace keeps its own flags and loses its own files', () => {
  for (const workspace of ['apps/web', 'apps/workers', 'apps/backend-api', 'packages/core', 'packages/server']) {
    const { scripts } = JSON.parse(readFileSync(new URL(`../${workspace}/package.json`, import.meta.url), 'utf8'));
    const command = commandFor(scripts.test, ['src/a.test.ts']);
    assert.match(command, /^(node|bun) .*test.* 'src\/a\.test\.ts'$/, workspace);
    assert.equal(command.match(/\.test\./g).length, 1, workspace);
    assert.doesNotMatch(command, /BLAST_TEST_SHARD|&&/, workspace);
  }
});
