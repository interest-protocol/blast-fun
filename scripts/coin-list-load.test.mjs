// A process reads the coin list after it has started, and a browser reads it from the page. A module that asks for a
// coin while it loads would stop either before that, and no other test sees it: they all start with a list.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SERVERS = [
  'apps/backend-api/src/app/api/start.ts',
  'apps/backend-api/src/app/hints/start.ts',
  'apps/workers/src/modules/social/worker/main.ts',
  'scripts/telegram-bot.ts',
  'scripts/telegram-owner.ts',
];
/** Every website file that names a module with coins in it. What these import loads with them. */
const WEBSITE = globSync('apps/web/src/**/*.{ts,tsx}', { cwd: ROOT })
  .filter((file) => !/\.(test|d)\.tsx?$|test-support/.test(file))
  .filter((file) => /coins\/coin-catalog|contracts\/create\./.test(readFileSync(ROOT + file, 'utf8')));

async function loads(hooks, files) {
  const code = [
    'import { registerHooks } from "node:module";',
    'registerHooks({ resolve: (name, context, next) => (name === "server-only" ? { shortCircuit: true, url: "data:text/javascript," } : next(name, context)) });',
    ...files.map((file) => `await import(${JSON.stringify(ROOT + file)});`),
    'process.exit(0);',
  ].join('\n');
  const child = spawn(process.execPath, ['--no-warnings', '--import', ROOT + hooks, '--experimental-strip-types', '--input-type=module', '--eval', code],
    { cwd: ROOT, env: { PATH: process.env.PATH }, stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', (text) => { errors += text; });
  const status = await new Promise((resolve) => { child.on('close', resolve); });
  assert.equal(status, 0, errors.slice(-2_000));
}

test('the API, live prices, the social worker and the bots load before there is a coin list', () =>
  loads('scripts/register-runtime-types.mjs', SERVERS));

test('the website loads before there is a coin list', () => {
  assert.ok(WEBSITE.length > 50);
  return loads('scripts/test-tsx-hooks.mjs', WEBSITE);
});
