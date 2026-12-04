import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { git } from './eslint/git-env.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'packages/core/src/lib/config/deployment-identity.ts';
const READER = /\bVERCEL_(?:ENV|TARGET_ENV|GIT_COMMIT_REF)\b/;
const SOURCE = /\.(?:ts|tsx|mjs|cjs|js)$/;
const TEST = /\.test\.|\/test\//;

test('only deployment-identity.ts reads the Vercel identity variables', () => {
  const files = git(['ls-files', 'apps', 'packages', 'scripts'], { cwd: ROOT })
    .split('\n')
    .filter((file) => SOURCE.test(file) && !TEST.test(file) && file !== OWNER);
  // A floor, because this scan's answer is a list it builds itself: run from a
  // subdirectory with no `cwd` it listed 35 files, passed, and said nothing.
  assert.ok(files.length > 1000, `only ${files.length} files scanned: this read a different tree`);
  const readers = files.filter((file) => READER.test(readFileSync(join(ROOT, file), 'utf8')));

  assert.deepEqual(readers, []);
});
