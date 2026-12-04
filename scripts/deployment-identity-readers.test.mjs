import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { git } from './eslint/git-env.mjs';

const OWNER = 'packages/core/src/lib/config/deployment-identity.ts';
const READER = /\bVERCEL_(?:ENV|TARGET_ENV|GIT_COMMIT_REF)\b/;
const SOURCE = /\.(?:ts|tsx|mjs|cjs|js)$/;
const TEST = /\.test\.|\/test\//;

test('only deployment-identity.ts reads the Vercel identity variables', () => {
  const files = git(['ls-files', 'apps', 'packages', 'scripts'])
    .split('\n')
    .filter((file) => SOURCE.test(file) && !TEST.test(file) && file !== OWNER);
  const readers = files.filter((file) => READER.test(readFileSync(file, 'utf8')));

  assert.deepEqual(readers, []);
});
