import { deploymentIdentity } from '../../../../packages/core/src/lib/config/deployment-identity.ts';
import { resolve } from 'node:path';
import { builtSecrets } from './built-secrets.mjs';
import { createHttp, checkedFixtureId, runCheck } from './check.mjs';
import { createCleanup } from './cleanup.mjs';
import { createDocsCheck } from './docs.mjs';
import { createCandidateFetch, gateConfiguration, refuseInvalidWebConfiguration, refusePreviewCredentials, startupReport, StartupFailure, uiOnlyFeaturePreview } from './runtime.mjs';

const args = process.argv.slice(2);
const build = args.length === 1 && args[0] === '--built';
const remote = args.length === 2 && args[0] === '--origin';
const controller = new AbortController();
const interrupt = () => { process.exitCode = 1; controller.abort(); };
process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
let cleanup; let deadline; let docs;
let stage = 'preflight';

async function closeSafely(close) {
  try { await close(); } catch (error) {
    console.error(JSON.stringify(startupReport(error, 'cleanup'))); process.exitCode = 1;
  }
}

try {
  if (!build && !remote) throw new StartupFailure('preflight', 'arguments');
  if (build) {
    const identity = deploymentIdentity(process.env);
    const preview = uiOnlyFeaturePreview(process.env);
    // Only production's staged site is checked before it goes live; no other release target exists.
    if (!preview && !identity.production) throw new StartupFailure('preflight', 'unsupported_topology');
    // A feature preview runs branch code: an operator credential in its environment is a leak, not a check.
    if (preview) refusePreviewCredentials(process.env);
    // The server parses these settings on every request; a bad one fails the build, not the site.
    refuseInvalidWebConfiguration(process.env);
    // A credential in the output fails the build, so no deployment ever holds it.
    stage = 'built-secrets';
    const secrets = await builtSecrets(resolve('.next'), process.env);
    if (secrets.found.length) throw new StartupFailure('built-secrets', `credential_in_output:${secrets.found.join(',')}`);
    // Recorded as skipped, never as passed: the release host checks the staged site with `--origin`.
    console.log(JSON.stringify({ gate: 'partner-api-live', skipped: preview ? 'ui_only_feature_preview' : 'checked_on_staged_site',
      target: identity.target, commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
      credentialsSearched: secrets.searched }));
  } else {
    const config = gateConfiguration(process.env, args[1]);
    const fixtureId = checkedFixtureId(process.env.BLAST_PARTNER_RELEASE_FIXTURE_UUID);
    deadline = setTimeout(interrupt, 240_000);
    cleanup = createCleanup(config.databaseUrl);
    // Lock loss cancels ordinary work; authenticated cleanup revocation keeps its independent timeout.
    const requestSignal = AbortSignal.any([controller.signal, cleanup.signal]);
    stage = 'checks';
    docs = createDocsCheck(requestSignal);
    const report = await runCheck({ http: createHttp({ origin: config.origin, adminOrigin: config.adminOrigin, token: config.token,
      readFetcher: createCandidateFetch(config.origin), signal: requestSignal }), cleanup, signal: requestSignal, docs, fixtureId });
    console.log(JSON.stringify({ gate: 'partner-api-live', target: 'hosted-release-candidate',
      candidateIngress: 'actual-hosted-ingress', docs: 'actual-docs.blast.fun',
      commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null, ...report }));
    if (!report.passed) process.exitCode = 1;
  }
} catch (error) {
  console.error(JSON.stringify(startupReport(error, stage)));
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  await closeSafely(() => cleanup?.close());
  await closeSafely(() => docs?.close());
  process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', interrupt);
}
