import { checkedAdminOrigin, checkedOrigin, GateFailure } from './check.mjs';
import { databaseConnectionUrl } from '../../../../packages/core/src/modules/database/topology.ts';
import { deploymentIdentity } from '../../../../packages/core/src/lib/config/deployment-identity.ts';
import { quotaNamespace } from '../../../../packages/core/src/lib/web-security/redis-rate-limits.ts';
import { parseWebConfig } from '../../src/lib/web-config.ts';

export class StartupFailure extends GateFailure {
  constructor(stage, category, status = null) {
    super(`Partner API gate ${stage} failed (${category}${status === null ? '' : `; HTTP ${status}`}).`);
    this.stage = stage; this.category = category; this.status = status;
  }
}

export function startupReport(error, stage) {
  const failure = error instanceof StartupFailure
    ? { stage: error.stage, category: error.category, readinessStatus: error.status }
    : { stage, category: 'startup_or_dependency_failure', readinessStatus: null };
  return { gate: 'partner-api-live', passed: false, cleanupConfirmed: false, failure };
}

/**
 * A generic Vercel feature preview (target `preview`, not the custom develop environment) is UI-only:
 * it publishes without the live check. A branch deployed there builds with its own code, so it never
 * holds an operator credential; check a preview from a trusted context with `--origin` instead.
 * The release host runs that same check on production's staged site before it goes live.
 */
export function uiOnlyFeaturePreview(environment) {
  // `dev` is the dev.blast.fun custom environment: risky branches under test, never an operator credential.
  return ['preview', 'dev'].includes(deploymentIdentity(environment).target);
}

/** Operator credentials a feature preview build must never be given (branch code runs with them). */
export const PREVIEW_FORBIDDEN_CREDENTIALS = Object.freeze(['PRESALE_ADMIN_TOKEN', 'CRON_SECRET']);

/** Fails a feature preview build that was handed an operator credential, naming none of its values. */
export function refusePreviewCredentials(environment) {
  if (PREVIEW_FORBIDDEN_CREDENTIALS.some((name) => environment[name] !== undefined))
    throw new StartupFailure('preflight', 'preview_operator_credential');
}

/** Validate configuration before either cleanup or key issuance can run. No network I/O. */
export function gateConfiguration(environment, origin) {
  let databaseUrl; let adminOrigin; let candidateOrigin;
  try { databaseUrl = databaseConnectionUrl(environment.DATABASE_URL); }
  catch { throw new StartupFailure('preflight', 'database_configuration'); }
  const token = environment.PRESALE_ADMIN_TOKEN;
  if (typeof token !== 'string' || token.length < 32)
    throw new StartupFailure('preflight', 'operator_credential');
  try {
    const authorization = `Bearer ${token}`;
    if (new Headers({ authorization }).get('authorization') !== authorization) throw new Error();
  }
  catch { throw new StartupFailure('preflight', 'operator_credential'); }
  try { adminOrigin = checkedAdminOrigin(environment.BLAST_BACKEND_API_ORIGIN); }
  catch { throw new StartupFailure('preflight', 'backend_origin'); }
  if ((environment.BLAST_BACKEND_GATEWAY_SECRET?.length ?? 0) < 32)
    throw new StartupFailure('preflight', 'backend_gateway_configuration');
  let identity;
  try {
    identity = deploymentIdentity(environment);
    quotaNamespace(environment.BLAST_REDIS_NAMESPACE, identity);
  }
  catch { throw new StartupFailure('preflight', 'quota_namespace_configuration'); }
  if (identity.target !== 'local' && !identity.production && (!identity.branch || identity.branch === 'local'))
    throw new StartupFailure('preflight', 'unsupported_topology');
  try { candidateOrigin = checkedOrigin(origin); }
  catch { throw new StartupFailure('preflight', 'candidate_origin'); }
  if (candidateOrigin === adminOrigin) throw new StartupFailure('preflight', 'unsupported_topology');
  return { databaseUrl, adminOrigin, token, origin: candidateOrigin };
}

/**
 * The build parses the settings the deployed server will (`web-config.ts`), so a bad one fails the
 * build, not requests. Production requires its five. The category names the variable (the message's first word),
 * never its value.
 */
export function refuseInvalidWebConfiguration(environment) {
  try { parseWebConfig(environment); }
  catch (error) {
    const name = error instanceof Error ? error.message.split(' ', 1)[0] : '';
    throw new StartupFailure('preflight', /^[A-Z][A-Z0-9_]*$/.test(name) ? `web_configuration:${name}` : 'web_configuration');
  }
}

/** Reads of the candidate only, without a private credential or a claimed client address. */
export function createCandidateFetch(origin, { fetcher = fetch } = {}) {
  checkedOrigin(origin);
  return async (input, init = {}) => {
    const target = new URL(input);
    const method = init.method ?? 'GET';
    const allowedPath = target.pathname.startsWith('/api/v1/') ||
      ['/api/social/presales', '/api/launchpad/search'].includes(target.pathname);
    if (target.origin !== origin || !allowedPath || !['GET', 'HEAD'].includes(method))
      throw new GateFailure('Candidate read escaped its configured transport.');
    const headers = new Headers(init.headers);
    if (headers.has('authorization') || headers.has('cookie'))
      throw new GateFailure('Candidate transport refuses private credentials.');
    headers.delete('x-vercel-forwarded-for');
    return fetcher(target, { ...init, headers, redirect: 'error', cache: 'no-store' });
  };
}
