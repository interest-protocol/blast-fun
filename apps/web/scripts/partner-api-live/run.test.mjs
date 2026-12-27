import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { builtApp } from './built-app.fixture.mjs';
import { uiOnlyFeaturePreview } from './runtime.mjs';

const FEATURE = { VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'claude/some-feature' };
const DEVELOP = { VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'develop', VERCEL_GIT_COMMIT_REF: 'develop' };
const PRODUCTION = { VERCEL: '1', VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' };
const TOKEN = 't'.repeat(40);

test('every generic feature preview is UI-only; develop and production are not', () => {
  assert.equal(uiOnlyFeaturePreview(FEATURE), true);
  assert.equal(uiOnlyFeaturePreview({ ...FEATURE, PRESALE_ADMIN_TOKEN: TOKEN }), true, 'a token never turns a branch build into the live check');
  assert.equal(uiOnlyFeaturePreview({ ...FEATURE, VERCEL_TARGET_ENV: 'dev', VERCEL_GIT_COMMIT_REF: 'dev' }), true, 'dev.blast.fun never holds an operator credential');
  assert.equal(uiOnlyFeaturePreview(DEVELOP), false, 'the custom develop environment is a release target');
  assert.equal(uiOnlyFeaturePreview({ VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'x' }), true, 'with no stated target, VERCEL_ENV is the target');
  assert.equal(uiOnlyFeaturePreview(PRODUCTION), false);
  assert.equal(uiOnlyFeaturePreview({}), false, 'a local run is not a preview');
});

/** The build's own command, `check:partner-live -- --built`, with only the given variables. */
function runBuilt(environment, cwd) {
  const run = fileURLToPath(new URL('./run.mjs', import.meta.url));
  return spawnSync(process.execPath, ['--no-warnings', run, '--built'], {
    cwd, env: { PATH: process.env.PATH, ...environment }, encoding: 'utf8', timeout: 60_000,
  });
}

test('a UI-only feature preview build publishes, recorded as skipped and never as passed', async t => {
  const result = runBuilt(FEATURE, await builtApp(t));
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout.trim().split('\n').at(-1));
  assert.deepEqual(report, { gate: 'partner-api-live', skipped: 'ui_only_feature_preview', target: 'preview', commit: null, credentialsSearched: 0 });
  assert.equal('passed' in report, false);
});

test('a feature preview build given an operator credential fails without running anything', () => {
  for (const credential of [{ PRESALE_ADMIN_TOKEN: TOKEN }, { PRESALE_ADMIN_TOKEN: '' }, { CRON_SECRET: TOKEN }]) {
    const result = runBuilt({ ...FEATURE, ...credential });
    assert.equal(result.status, 1, Object.keys(credential)[0]);
    const report = JSON.parse(result.stderr.trim().split('\n').at(-1));
    assert.deepEqual([report.passed, report.failure.stage, report.failure.category], [false, 'preflight', 'preview_operator_credential']);
    assert.equal(`${result.stdout}${result.stderr}`.includes(TOKEN), false, 'the value is never printed');
    assert.equal(result.stdout.includes('skipped'), false);
  }
});

test('develop and production fail closed without their web settings', () => {
  for (const environment of [{ ...DEVELOP, BLAST_NETWORK: 'mainnet' }, PRODUCTION]) {
    const result = runBuilt(environment);
    assert.equal(result.status, 1, `${environment.VERCEL_TARGET_ENV} must not publish with settings its server refuses`);
    const report = JSON.parse(result.stderr.trim().split('\n').at(-1));
    assert.equal(report.passed, false);
    assert.equal(report.failure.stage, 'preflight');
    assert.equal(result.stdout.includes('skipped'), false);
  }
});

const READY = { ...PRODUCTION, NODE_ENV: 'production', BLAST_BACKEND_API_ORIGIN: 'https://backend.test',
  BLAST_BACKEND_GATEWAY_SECRET: 'g'.repeat(40), BLAST_REDIS_NAMESPACE: 'mainnet:deploy_1-a', BLAST_GATE_SECRET: 's'.repeat(40),
  NEXT_PUBLIC_SITE_URL: 'https://www.blast.test', NEXT_PUBLIC_FIXTURE_TOKEN: 'public-by-design', PRESALE_ADMIN_TOKEN: TOKEN };

test('a clean production build leaves the partner check to the staged site and never claims it passed', async t => {
  const result = runBuilt(READY, await builtApp(t, { 'static/chunks/app.js': 'fetch("/public-by-design")', 'cache/fetch': TOKEN }));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { gate: 'partner-api-live', skipped: 'checked_on_staged_site',
    target: 'production', commit: null, credentialsSearched: 3 });
});

test('a credential anywhere in the output fails the build, naming it without its value', async t => {
  for (const file of ['static/chunks/app.js', 'server/app/page.html', 'required-server-files.json']) {
    const result = runBuilt(READY, await builtApp(t, { [file]: `before ${TOKEN} after` }));
    assert.equal(result.status, 1, file);
    assert.equal(JSON.parse(result.stderr).failure.category, 'credential_in_output:PRESALE_ADMIN_TOKEN');
    assert.equal(`${result.stdout}${result.stderr}`.includes(TOKEN), false, 'the value is never printed');
  }
});

test('a build without its output fails instead of passing an empty search', async t => {
  assert.equal(runBuilt(READY, await builtApp(t, null)).status, 1);
});
