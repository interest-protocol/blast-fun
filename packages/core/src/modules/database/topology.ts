import { deploymentIdentity } from "../../lib/config/deployment-identity.ts";

/**
 * Production is one Render PostgreSQL server in Virginia, beside the Vercel functions, shared with
 * blast-infra. It has no pooler and no read replica: each setting is another login on that server.
 *
 * - `DATABASE_URL`: writes and consistency-sensitive, social and moderation reads;
 * - `DATABASE_REPLICA_URL`: committed reads, for chain joins;
 * - `DATABASE_MIGRATION_URL`: migrations;
 * - `WATCHER_DATABASE_URL`: the operational worker's own process (never the web app's).
 *
 * Each accessor fails closed: a missing endpoint, or one that names another host, database or
 * login, throws. Nothing falls back to another endpoint. Messages name variables only; a URL may
 * carry a password.
 */

type Environment = Readonly<Record<string, string | undefined>>;

interface Endpoint {
  readonly url: string;
  readonly render: boolean;
  readonly host: string;
  readonly port: string;
  readonly database: string;
  readonly login: string;
}

export function databaseEndpoint(name: string, raw: string | undefined, environment: Environment): Endpoint | null {
  const value = raw?.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a PostgreSQL URL.`);
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error(`${name} must be a PostgreSQL URL.`);
  }
  if (["host", "hostaddr", "port", "user", "password"].some((key) => url.searchParams.has(key))) {
    throw new Error(`${name} must use the URL authority for connection identity.`);
  }
  const host = url.hostname.toLowerCase();
  const endpoint: Endpoint = {
    url: value,
    render: /^dpg-[a-z0-9]+-[a-z]\.virginia-postgres\.render\.com$/.test(host),
    host,
    port: url.port || "5432",
    database: decodeURIComponent(url.pathname.replace(/^\//, "")),
    login: decodeURIComponent(url.username),
  };

  assertEndpoint(name, endpoint, url, environment);
  return endpoint;
}

const reportingLogins = {
  DEFILLAMA_READ_DATABASE_URL: "BLAST_RENDER_REPORTING_READER_LOGIN",
  DEFILLAMA_WRITE_DATABASE_URL: "BLAST_RENDER_REPORTING_WRITER_LOGIN",
  DEFILLAMA_SOURCE_DATABASE_URL: "BLAST_RENDER_REPORTING_SOURCE_LOGIN",
} as const;

const serviceCredentials = [
  "DATABASE_URL", "DATABASE_REPLICA_URL", "DATABASE_MIGRATION_URL",
  "WATCHER_DATABASE_URL", "PARTNER_VERIFIER_DATABASE_URL", ...Object.keys(reportingLogins),
] as const;

function assertDistinctRenderLogin(name: string, login: string, environment: Environment): void {
  if (!serviceCredentials.some((key) => key === name)) return;
  for (const other of serviceCredentials) {
    const value = environment[other];
    if (other === name || !value) continue;
    let otherLogin: string;
    try {
      otherLogin = decodeURIComponent(new URL(value).username);
    } catch {
      throw new Error(`${other} must be a PostgreSQL URL.`);
    }
    if (otherLogin === login) {
      throw new Error(`${name} and ${other} must use different logins.`);
    }
  }
}

function assertReportingLogin(name: string, login: string, environment: Environment): void {
  const settings = Object.entries(reportingLogins);
  const ownSetting = settings.find(([connection]) => connection === name)?.[1];
  if (ownSetting) {
    const principals = Object.values(reportingLogins).map((setting) => environment[setting]);
    if (principals.some((principal) => !principal?.trim()) || new Set(principals).size !== principals.length) {
      throw new Error("Render reporting requires three different logins.");
    }
    if (login !== environment[ownSetting]) {
      throw new Error(`${name} must use its dedicated Render reporting login.`);
    }
  } else if (serviceCredentials.includes(name) && settings.some(([, setting]) => environment[setting] === login)) {
    throw new Error(`${name} must use a different login from the Render reporting roles.`);
  }
}

function assertConfiguredRenderEndpoint(name: string, endpoint: Endpoint, environment: Environment): void {
  if (!endpoint.render || endpoint.host !== environment.BLAST_RENDER_POSTGRES_HOST) {
    throw new Error(`${name} must name the configured Render database host.`);
  }
  if (name === "DATABASE_REPLICA_URL" && endpoint.login !== environment.BLAST_RENDER_READER_LOGIN) {
    throw new Error("DATABASE_REPLICA_URL must use the dedicated Render read login.");
  }
  if (serviceCredentials.some((key) => key === name && key !== "DATABASE_REPLICA_URL")
      && endpoint.login === environment.BLAST_RENDER_READER_LOGIN) {
    throw new Error(`${name} must use a different login from the dedicated Render reader.`);
  }
  const reporting = name === "DEFILLAMA_READ_DATABASE_URL" || name === "DEFILLAMA_WRITE_DATABASE_URL";
  const database = reporting ? environment.BLAST_RENDER_REPORTING_DATABASE : environment.BLAST_RENDER_APP_DATABASE;
  if (!database || endpoint.database !== database ||
      (reporting && database === environment.BLAST_RENDER_APP_DATABASE)) {
    throw new Error(`${name} must name its configured Render database.`);
  }
  assertDistinctRenderLogin(name, endpoint.login, environment);
  assertReportingLogin(name, endpoint.login, environment);
}

function assertRenderConnection(name: string, endpoint: Endpoint, url: URL): void {
  if (endpoint.port !== "5432" || !endpoint.login || !url.password || !endpoint.database || url.hash) {
    throw new Error(`${name} must name a Render database and login on port 5432.`);
  }
  if (url.searchParams.size !== 1 || url.searchParams.get("sslmode") !== "verify-full") {
    throw new Error(`${name} must use sslmode=verify-full as its only Render connection option.`);
  }
}

/** Production rules apply wherever the deployment identity says production: Vercel, a worker or a backend. */
function assertEndpoint(name: string, endpoint: Endpoint, url: URL, environment: Environment): void {
  if (environment.BLAST_RENDER_POSTGRES_HOST !== undefined) {
    assertConfiguredRenderEndpoint(name, endpoint, environment);
  } else if (deploymentIdentity(environment).production) {
    throw new Error(`${name} requires BLAST_RENDER_POSTGRES_HOST in production.`);
  }
  if (endpoint.render) {
    assertRenderConnection(name, endpoint, url);
  }
}

function namesRenderPostgres(value: string, name: string): boolean {
  try {
    const url = new URL(value);
    const hosts = [decodeURIComponent(url.hostname), ...url.searchParams.getAll("host")];
    return hosts.some((host) => {
      const normalized = host.toLowerCase().replace(/\.$/, "");
      return normalized.endsWith("-postgres.render.com") || /^dpg-[a-z0-9]+-[a-z]$/.test(normalized);
    });
  } catch {
    throw new Error(`${name} must be a PostgreSQL URL.`);
  }
}

/** Pool constructors apply the same rules when an operator passes a direct URL. */
export function databaseConnectionUrl(
  value: string,
  name = "Database URL",
  environment: Environment = process.env,
): string {
  const endpoint = databaseEndpoint(name, value, environment);
  if (!endpoint) throw new Error("Database URL is required.");
  return endpoint.url;
}

/** Outside production, standalone reporting keeps its own connection options unless it names Render. */
export function reportingConnectionUrl(value: string, name: string, environment: Environment = process.env): string {
  if (environment.BLAST_RENDER_POSTGRES_HOST === undefined && !deploymentIdentity(environment).production &&
      (value.startsWith("/") || !namesRenderPostgres(value, name))) return value;
  return databaseConnectionUrl(value, name, environment);
}

function primary(environment: Environment): Endpoint {
  const endpoint = databaseEndpoint("DATABASE_URL", environment.DATABASE_URL, environment);
  if (!endpoint) {
    throw new Error("DATABASE_URL is required.");
  }
  return endpoint;
}

/** The runtime login: writes and consistency-sensitive reads. */
export function primaryPooledUrl(environment: Environment = process.env): string {
  return primary(environment).url;
}

/** Fresh partner grants use a separate login on exactly the server behind `DATABASE_URL`. */
export function partnerVerifierPooledUrl(environment: Environment = process.env): string {
  const main = primary(environment);
  const name = "PARTNER_VERIFIER_DATABASE_URL";
  const verifier = databaseEndpoint(name, environment[name], environment);
  if (!verifier) throw new Error(`${name} is required for partner verification.`);
  if (verifier.host !== main.host || verifier.port !== main.port) {
    throw new Error(`${name} must name the primary behind DATABASE_URL.`);
  }
  if (verifier.database !== main.database)
    throw new Error(`${name} must name the same database as DATABASE_URL.`);
  if (!verifier.login || verifier.login === main.login)
    throw new Error(`${name} must use a different login than DATABASE_URL.`);
  // A role override would evade the login boundary, including on local fixtures.
  if (new URL(verifier.url).searchParams.has("options"))
    throw new Error(`${name} must not override the database role through connection options.`);
  return verifier.url;
}

/**
 * The committed-read login, for chain joins. Never the runtime connection: one that is missing or
 * repeats `DATABASE_URL` is a configuration error, not a reason to read with the writing login.
 */
export function replicaPooledUrl(environment: Environment = process.env): string {
  const main = primary(environment);
  const replica = databaseEndpoint("DATABASE_REPLICA_URL", environment.DATABASE_REPLICA_URL, environment);
  if (!replica) {
    throw new Error("DATABASE_REPLICA_URL is required for chain reads.");
  }
  if (replica.url === main.url) {
    throw new Error("DATABASE_REPLICA_URL must not repeat DATABASE_URL.");
  }
  if (replica.database !== main.database) {
    throw new Error("DATABASE_REPLICA_URL must name the same database as DATABASE_URL.");
  }
  return replica.url;
}

/**
 * The migration login: `DATABASE_MIGRATION_URL`, or a `DATABASE_URL` that does not name Render (a
 * local database, or a one-off `DATABASE_URL=<local> npm run db:migrate`).
 */
export function migrationDatabaseUrl(environment: Environment = process.env): string {
  const migration = databaseEndpoint("DATABASE_MIGRATION_URL", environment.DATABASE_MIGRATION_URL, environment);
  const runtime = databaseEndpoint("DATABASE_URL", environment.DATABASE_URL, environment);
  if (!migration) {
    if (!runtime) throw new Error("DATABASE_MIGRATION_URL or DATABASE_URL is required to migrate.");
    if (runtime.render) throw new Error("DATABASE_MIGRATION_URL is required for Render migrations.");
    return runtime.url;
  }
  if (!runtime) return migration.url;
  assertMigrationPrimary(migration, runtime);
  return migration.url;
}

function assertMigrationPrimary(migration: Endpoint, runtime: Endpoint): void {
  if (migration.host !== runtime.host || migration.port !== runtime.port) {
    throw new Error("DATABASE_MIGRATION_URL must name the primary behind DATABASE_URL.");
  }
  if (migration.database !== runtime.database) {
    throw new Error("DATABASE_MIGRATION_URL must name the same database as DATABASE_URL.");
  }
  if (migration.render && migration.login === runtime.login) {
    throw new Error("DATABASE_MIGRATION_URL must use a different login than DATABASE_URL.");
  }
}

/**
 * The operational worker's endpoint: `WATCHER_DATABASE_URL`, as the watcher login (`blast_watch`,
 * holding only `blast_watcher`). The web app never reads this variable; when the worker's
 * environment also carries `DATABASE_URL`, the two logins must differ.
 */
export function watcherPooledUrl(environment: Environment = process.env): string {
  const watcher = databaseEndpoint("WATCHER_DATABASE_URL", environment.WATCHER_DATABASE_URL, environment);
  if (!watcher) {
    throw new Error("WATCHER_DATABASE_URL is required.");
  }
  const runtime = databaseEndpoint("DATABASE_URL", environment.DATABASE_URL, environment);
  if (watcher.render && runtime?.render && runtime.login === watcher.login) {
    throw new Error("WATCHER_DATABASE_URL must use its own login, not the web runtime's.");
  }
  return watcher.url;
}
