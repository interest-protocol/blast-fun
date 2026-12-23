import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'contributor-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ['scripts', 'apps/web']) mkdirSync(join(cwd, dir), { recursive: true });
  for (const file of ['contributor-checks.sh', 'contributor-summary.mjs', 'install-contributor-hook.sh', 'contributor-pre-push.sh']) {
    copyFileSync(new URL(file, import.meta.url), join(cwd, 'scripts', file));
  }
  for (const name of ['npm', 'npx']) {
    const file = join(cwd, name);
    writeFileSync(file, `#!/usr/bin/env bash
echo "$@\${BLAST_TEST_SHARD:+ shard=$BLAST_TEST_SHARD}"
if [ "$*" = test ]; then
  for i in {1..30}; do echo "✔ rejects validation error $i"; done
  echo "✖ spacing scale"
  echo "test at example.ts:42"
  echo "AssertionError: design rule"
  for i in {1..12}; do echo "footer $i"; done
  exit 1
fi
`);
    chmodSync(file, 0o755);
  }
  const summary = join(cwd, 'summary');
  const env = { ...process.env, PATH: cwd + ':' + process.env.PATH, GITHUB_STEP_SUMMARY: summary, CONTRIBUTOR_BASE: 'HEAD' };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  const run = (command, ...args) => spawnSync(command, args, { cwd, env, encoding: 'utf8' });
  assert.equal(run('git', 'init', '-q').status, 0);
  assert.equal(run('git', '-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '--allow-empty', '-qm', 'base').status, 0);
  return { run, cwd, summary };
}

test('a failed unit suite is summarized, partner checks still run and the job fails', t => {
  const { run, summary } = fixture(t);
  const result = run('bash', 'scripts/contributor-checks.sh', 'tests');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /run test:partner-live/);
  assert.match(readFileSync(summary, 'utf8'), /Unit tests[\s\S]*spacing scale[\s\S]*example.ts:42[\s\S]*AssertionError: design rule/);
});

test('the checks before a push read the checkout they run in, not the folder Git hands the hook', t => {
  const { run, cwd } = fixture(t);
  writeFileSync(join(cwd, 'scripts/contributor-checks.sh'), 'echo "mode=$1 dir=${GIT_DIR:-none}"');
  const result = run('bash', '-c', 'echo "refs/heads/a $(git rev-parse HEAD) refs/heads/a 0" | GIT_DIR=$PWD/.git bash scripts/contributor-pre-push.sh');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'mode=quick dir=none');
});

test('the unit test lanes pass on their shard, and the other lanes share out the rest', t => {
  const { run } = fixture(t);
  const web = run('bash', 'scripts/contributor-checks.sh', 'web', '2/3');
  assert.equal(web.status, 0, web.stderr);
  assert.match(web.stdout, /test -w @blast\/web shard=2\/3/);
  const lanes = Object.fromEntries(['backend', 'packages', 'build', 'baseline'].map(lane => {
    const result = run('bash', 'scripts/contributor-checks.sh', lane);
    return [lane, result.stdout];
  }));
  assert.match(lanes.backend, /run test:backend[\s\S]*run test:partner-live/);
  assert.match(lanes.packages, /run test:packages/);
  assert.match(lanes.build, /run build -w @blast\/web/);
  assert.match(lanes.baseline, /run lint[\s\S]*run typecheck/);
  for (const lane of ['backend', 'packages', 'build']) assert.doesNotMatch(lanes[lane], /run lint|typecheck/, lane);
  assert.doesNotMatch(lanes.baseline, /run build/);
  const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;
  assert.equal(scripts['test:other'], 'npm run test:backend && npm run test:packages', 'local and CI run the same suites');
});

test('main runs React and types without the build or unit suites', t => {
  const { run, cwd } = fixture(t);
  writeFileSync(join(cwd, 'scripts/react-doctor-gate.mjs'), 'console.log("ledger")');
  const result = run('bash', 'scripts/contributor-checks.sh', 'main');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /run lint[\s\S]*--scope lines --base [a-f0-9]+[\s\S]*ledger[\s\S]*run typecheck/);
  assert.doesNotMatch(result.stdout, /build|Unit tests/i);
});

test('installing a hook preserves an existing pre-push check', t => {
  const { run, cwd } = fixture(t);
  const hook = join(cwd, '.git/hooks/pre-push');
  assert.equal(run('bash', 'scripts/install-contributor-hook.sh').status, 0);
  writeFileSync(hook, 'existing');
  assert.notEqual(run('bash', 'scripts/install-contributor-hook.sh').status, 0);
  assert.equal(readFileSync(hook, 'utf8'), 'existing');
});
