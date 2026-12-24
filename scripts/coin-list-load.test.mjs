// A process reads the coin list after it has started. A module that asks for a coin while it loads would stop the
// process before that, and no other test sees it: they all start with a list.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const ENTRIES = [
  'apps/backend-api/src/app/api/start.ts',
  'apps/backend-api/src/app/hints/start.ts',
  'apps/workers/src/modules/social/worker/main.ts',
  'scripts/telegram-bot.ts',
  'scripts/telegram-owner.ts',
];

test('the API, live prices, the social worker and the bots load before there is a coin list', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const load = ENTRIES.map((entry) => `await import(${JSON.stringify(`${root}${entry}`)});`).join('\n');
  const { status, stderr } = spawnSync(process.execPath, [
    '--no-warnings', '--import', `${root}scripts/register-runtime-types.mjs`, '--experimental-strip-types',
    '--input-type=module', '--eval', `${load}\nprocess.exit(0);`,
  ], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.equal(status, 0, stderr.slice(-2_000));
});
