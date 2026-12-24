// The coin list is not in the code: a program that shows or prices a listed coin has to read it as it starts. One that
// only shares a file with such a program is named here with the reason it needs none.
import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const COINS = 'packages/core/src/modules/social/coins';
const PROGRAMS = ['apps/backend-api/src/*.ts', 'apps/workers/src/modules/**/main.ts', 'apps/web/scripts/*.ts', 'scripts/*.ts'];
const NEEDS_NO_LIST = {
  'apps/web/scripts/competitions.ts': 'stores and lists what the operator typed',
  'apps/web/scripts/generate-relay-routes.ts': 'writes route names',
  'apps/web/scripts/launchpad-moderation.ts': 'hides and restores posts',
  'apps/web/scripts/swap-tracking.ts': 'reads receipts by transaction',
  'apps/workers/src/modules/vault-buyback/main.ts': 'reads the pools of Blast launches alone',
};
const ALIASES = { '@blast/core/': 'packages/core/src/', '@blast/server/': 'packages/server/src/', '#workers/': 'apps/workers/src/', '#web/': 'apps/web/src/' };
const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;"']*?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']/g;

function importsOf(file) {
  return [...readFileSync(file, 'utf8').matchAll(IMPORT)].flatMap(([, named, dynamic]) => {
    const name = named ?? dynamic;
    const alias = Object.keys(ALIASES).find((prefix) => name.startsWith(prefix));
    if (!alias && !name.startsWith('.')) return [];
    const target = alias ? join(ROOT, ALIASES[alias], name.slice(alias.length)) : join(dirname(file), name);
    return [target, `${target}.ts`, `${target}.tsx`].filter((path) => existsSync(path) && statSync(path).isFile()).slice(0, 1);
  });
}

function filesOf(program) {
  const files = new Set([program]);
  for (const file of files) for (const next of importsOf(file)) files.add(next);
  return new Set([...files].map((file) => relative(ROOT, file)));
}

test('every program that can ask for a listed coin reads the coin list', () => {
  const programs = PROGRAMS.flatMap((pattern) => globSync(pattern, { cwd: ROOT })).filter((file) => !file.includes('.test.'));
  const without = programs.filter((program) => {
    const files = filesOf(join(ROOT, program));
    return files.has(`${COINS}/coin-catalog.ts`) && !files.has(`${COINS}/listed-coins.ts`);
  });
  assert.deepEqual(without.sort(), Object.keys(NEEDS_NO_LIST));
});
