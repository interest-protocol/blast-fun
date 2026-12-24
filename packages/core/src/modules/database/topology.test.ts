import assert from "node:assert/strict";
import test from "node:test";
import { createPool } from "./pool.ts";

import {
  databaseConnectionUrl,
  reportingConnectionUrl,
  migrationDatabaseUrl,
  primaryPooledUrl,
  partnerVerifierPooledUrl,
  replicaPooledUrl,
  watcherPooledUrl,
} from "./topology.ts";

const managedHost = "dpg-example-a.virginia-postgres.render.com";
const managedUrl = (user: string, database = "main") =>
  `postgresql://${user}:${user}-secret@${managedHost}/${database}?sslmode=verify-full`;
const managed = {
  BLAST_DEPLOYMENT_TARGET: "production",
  BLAST_RENDER_POSTGRES_HOST: managedHost,
  BLAST_RENDER_APP_DATABASE: "main",
  BLAST_RENDER_REPORTING_DATABASE: "reporting",
  BLAST_RENDER_READER_LOGIN: "committed_reader",
  BLAST_RENDER_REPORTING_READER_LOGIN: "report_reader",
  BLAST_RENDER_REPORTING_WRITER_LOGIN: "report_writer",
  BLAST_RENDER_REPORTING_SOURCE_LOGIN: "report_source",
  DATABASE_URL: managedUrl("runtime"),
  DATABASE_REPLICA_URL: managedUrl("committed_reader"),
  DATABASE_MIGRATION_URL: managedUrl("schema_owner"),
};
const unconfigured = { BLAST_DEPLOYMENT_TARGET: "production" };
const LOCAL = "postgres://runner:local-secret@127.0.0.1:5433/blast";
/** The provider before Render: any other managed host stands for it. */
const FOREIGN = "postgresql://runtime:runtime-secret@ep-bold-1-pooler.c-2.us-east-1.aws.neon.tech/main?sslmode=verify-full";

function refusal(read: () => unknown, expected: RegExp): void {
  assert.throws(read, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, expected);
    assert.doesNotMatch(error.message, /secret|runtime:|committed_reader|schema_owner|dpg-|ep-/);
    return true;
  });
}

test("loopback databases need no Render settings", () => {
  const local = {
    DATABASE_URL: "postgres://blast:blast@127.0.0.1:5433/blast",
    DATABASE_REPLICA_URL: "postgres://blast:blast@127.0.0.1:5433/blast?options=-c%20role%3Dblast_replica",
  };
  assert.equal(primaryPooledUrl(local), local.DATABASE_URL);
  assert.equal(replicaPooledUrl(local), local.DATABASE_REPLICA_URL);
  assert.equal(migrationDatabaseUrl(local), local.DATABASE_URL, "a local primary migrates itself");
});

test("a missing endpoint fails closed instead of falling back", () => {
  refusal(() => primaryPooledUrl({}), /DATABASE_URL is required/);
  refusal(() => primaryPooledUrl({ DATABASE_URL: "   " }), /DATABASE_URL is required/);
  refusal(() => replicaPooledUrl({ ...managed, DATABASE_REPLICA_URL: undefined }), /DATABASE_REPLICA_URL is required/);
  refusal(() => replicaPooledUrl({ ...managed, DATABASE_URL: undefined }), /DATABASE_URL is required/);
  refusal(() => migrationDatabaseUrl({}), /DATABASE_MIGRATION_URL or DATABASE_URL is required/);
  refusal(() => watcherPooledUrl(managed), /WATCHER_DATABASE_URL is required/);
});

test("endpoints that disagree outside production are refused without leaking secrets", () => {
  const local = { DATABASE_URL: LOCAL };
  const cases: Array<[Record<string, string>, (env: Record<string, string>) => unknown, RegExp]> = [
    [{ DATABASE_URL: "mysql://runtime:runtime-secret@host/blast" }, primaryPooledUrl, /DATABASE_URL must be a PostgreSQL URL/],
    [{ DATABASE_URL: "not a url runtime-secret" }, primaryPooledUrl, /DATABASE_URL must be a PostgreSQL URL/],
    [{ ...local, DATABASE_REPLICA_URL: LOCAL }, replicaPooledUrl, /DATABASE_REPLICA_URL must not repeat DATABASE_URL/],
    [{ ...local, DATABASE_REPLICA_URL: LOCAL.replace("/blast", "/other") }, replicaPooledUrl, /DATABASE_REPLICA_URL must name the same database/],
    [{ ...local, DATABASE_MIGRATION_URL: LOCAL.replace("127.0.0.1", "127.0.0.2") }, migrationDatabaseUrl, /DATABASE_MIGRATION_URL must name the primary behind DATABASE_URL/],
    [{ ...local, DATABASE_MIGRATION_URL: LOCAL.replace(":5433", ":5434") }, migrationDatabaseUrl, /DATABASE_MIGRATION_URL must name the primary behind DATABASE_URL/],
    [{ ...local, DATABASE_MIGRATION_URL: LOCAL.replace("/blast", "/other") }, migrationDatabaseUrl, /DATABASE_MIGRATION_URL must name the same database/],
  ];
  for (const [environment, read, expected] of cases) refusal(() => read(environment), expected);
});

test("production without its Render settings refuses every address, whichever process asks", () => {
  for (const marker of [
    unconfigured,
    { BLAST_WORKER_ENVIRONMENT: "production" },
    { VERCEL: "1", VERCEL_ENV: "production" },
  ]) {
    for (const url of [LOCAL, FOREIGN, managed.DATABASE_URL]) {
      refusal(() => primaryPooledUrl({ ...marker, DATABASE_URL: url }), /DATABASE_URL requires BLAST_RENDER_POSTGRES_HOST in production/);
      refusal(() => watcherPooledUrl({ ...marker, WATCHER_DATABASE_URL: url }), /WATCHER_DATABASE_URL requires BLAST_RENDER_POSTGRES_HOST/);
      refusal(() => databaseConnectionUrl(url, "DIRECT_URL", marker), /DIRECT_URL requires BLAST_RENDER_POSTGRES_HOST/);
    }
  }
  assert.equal(watcherPooledUrl({ BLAST_WORKER_ENVIRONMENT: "non-production", WATCHER_DATABASE_URL: LOCAL }), LOCAL);
});

test("query parameters cannot override the endpoint or login checked by topology", () => {
  for (const parameter of ["host", "hostaddr", "port", "user", "password"]) {
    const url = `${LOCAL}?${parameter}=override`;
    refusal(() => primaryPooledUrl({ DATABASE_URL: url }), /DATABASE_URL must use the URL authority for connection identity/);
    refusal(() => createPool(url), /Database URL must use the URL authority for connection identity/);
  }
});

test("direct pool construction cannot bypass Render TLS", async () => {
  const url = managed.DATABASE_MIGRATION_URL;
  for (const mode of ["require", "verify-ca", "prefer", "disable", "no-verify"]) {
    refusal(() => createPool(url.replace("verify-full", mode)), /Database URL must use sslmode=verify-full/);
  }
  const pool = createPool(url, { max: 1 });
  assert.equal(pool.options.connectionString, url);
  await pool.end();
});

test("partner verifier requires a distinct login on exactly the same server and database", () => {
  const verifier = managedUrl("verifier");
  assert.equal(partnerVerifierPooledUrl({ ...managed, PARTNER_VERIFIER_DATABASE_URL: verifier }), verifier);
  const local = { DATABASE_URL: "postgres://writer:runtime-secret@127.0.0.1:5433/blast",
    PARTNER_VERIFIER_DATABASE_URL: "postgres://verifier:verifier-secret@127.0.0.1:5433/blast" };
  assert.equal(partnerVerifierPooledUrl(local), local.PARTNER_VERIFIER_DATABASE_URL);
  for (const [value, expected] of [
    [undefined, /PARTNER_VERIFIER_DATABASE_URL is required/],
    [managed.DATABASE_URL, /different login/],
    [verifier.replace("/main?", "/other?"), /configured Render database/],
    [verifier.replace("verify-full", "disable"), /sslmode=verify-full/],
    ["not a URL verifier-secret", /PostgreSQL URL/],
  ] as const) refusal(() => partnerVerifierPooledUrl({ ...managed, PARTNER_VERIFIER_DATABASE_URL: value }), expected);
  const verify = (from: string, to: string) => () => partnerVerifierPooledUrl({
    ...local, PARTNER_VERIFIER_DATABASE_URL: local.PARTNER_VERIFIER_DATABASE_URL.replace(from, to) });
  refusal(verify("127.0.0.1", "127.0.0.2"), /primary behind/);
  refusal(verify(":5433", ":5434"), /primary behind/);
  refusal(verify("/blast", "/other"), /same database/);
  refusal(verify("verifier:", "writer:"), /different login/);
  refusal(verify("/blast", "/blast?options=-c%20role%3Dblast_web"), /must not override/);
});

test("a single Render server keeps distinct writer, reader, migration and reporting connections", () => {
  assert.equal(primaryPooledUrl(managed), managed.DATABASE_URL);
  assert.equal(replicaPooledUrl(managed), managed.DATABASE_REPLICA_URL);
  assert.equal(migrationDatabaseUrl(managed), managed.DATABASE_MIGRATION_URL);
  assert.equal(watcherPooledUrl({ ...managed, WATCHER_DATABASE_URL: managedUrl("watcher") }), managedUrl("watcher"));
  const reporting = managedUrl("report_reader", "reporting");
  assert.equal(databaseConnectionUrl(reporting, "DEFILLAMA_READ_DATABASE_URL", managed), reporting);
});

test("production Render connections require the configured host, database and verified TLS", () => {
  for (const raw of [
    managed.DATABASE_URL.replace(managedHost, "dpg-other-a.virginia-postgres.render.com"),
    managed.DATABASE_URL.replace(managedHost, "dpg-example-a"),
    managed.DATABASE_URL.replace(managedHost, managedHost + ":5433"),
    managed.DATABASE_URL.replace("/main?", "/wrong?"),
    managed.DATABASE_URL.replace("verify-full", "require"),
    managed.DATABASE_URL + "&sslmode=verify-full",
    managed.DATABASE_URL + "&uselibpqcompat=true",
    managed.DATABASE_URL + "&ssl=false",
    managed.DATABASE_URL + "&options=-c%20role%3Dadmin",
    managed.DATABASE_URL.replace("runtime:", ":"),
    FOREIGN,
  ]) {
    assert.throws(() => primaryPooledUrl({ ...managed, DATABASE_URL: raw }), /DATABASE_URL/);
  }
  assert.throws(() => databaseConnectionUrl(managed.DATABASE_URL, "DEFILLAMA_WRITE_DATABASE_URL", managed), /database/);
});

test("Render rejects reused privileged credentials and a missing dedicated reader", () => {
  assert.throws(() => replicaPooledUrl({ ...managed, DATABASE_REPLICA_URL: managed.DATABASE_URL }), /login/);
  assert.throws(() => replicaPooledUrl({ ...managed, DATABASE_REPLICA_URL: managed.DATABASE_MIGRATION_URL }), /login/);
  assert.throws(() => replicaPooledUrl({ ...managed, BLAST_RENDER_READER_LOGIN: undefined }), /login/);
  assert.throws(() => primaryPooledUrl({ ...managed, DATABASE_URL: managed.DATABASE_REPLICA_URL }), /login/);
  assert.throws(() => migrationDatabaseUrl({ ...managed, DATABASE_MIGRATION_URL: undefined }), /is required/);
  assert.throws(() => migrationDatabaseUrl({ ...managed, DATABASE_MIGRATION_URL: managed.DATABASE_URL }), /login/);
  assert.throws(() => watcherPooledUrl({ ...managed, WATCHER_DATABASE_URL: managed.DATABASE_URL }), /login/);
});

test("Render refuses a migration login shared by the reader or verifier", () => {
  const migrate = managed.DATABASE_MIGRATION_URL;
  assert.throws(() => replicaPooledUrl({ ...managed, BLAST_RENDER_READER_LOGIN: "schema_owner",
    DATABASE_REPLICA_URL: migrate }), /different logins/);
  assert.throws(() => partnerVerifierPooledUrl({ ...managed, PARTNER_VERIFIER_DATABASE_URL: migrate }), /different logins/);
});

test("Render reporting pins the API, publisher and source principals across processes", () => {
  for (const [name, login, db] of [
    ["DEFILLAMA_READ_DATABASE_URL", "report_reader", "reporting"],
    ["DEFILLAMA_WRITE_DATABASE_URL", "report_writer", "reporting"],
    ["DEFILLAMA_SOURCE_DATABASE_URL", "report_source", "main"],
  ] as const) {
    const url = managedUrl(login, db);
    assert.equal(reportingConnectionUrl(url, name, managed), url);
    assert.throws(() => reportingConnectionUrl(managedUrl("unexpected", db), name, managed), /dedicated/);
  }
  assert.throws(() => reportingConnectionUrl(managedUrl("report_writer", "reporting"), "DEFILLAMA_READ_DATABASE_URL",
    { ...managed, BLAST_RENDER_REPORTING_READER_LOGIN: "report_writer" }), /different login/);
  assert.throws(() => reportingConnectionUrl(managedUrl("report_reader", "reporting"), "DEFILLAMA_READ_DATABASE_URL",
    { ...managed, BLAST_RENDER_REPORTING_SOURCE_LOGIN: undefined }), /three different logins/);
  assert.throws(() => primaryPooledUrl({ ...managed, DATABASE_URL: managedUrl("report_reader") }), /different login/);
});

test("standalone reporting keeps its own connection outside production and never an unverified Render one", () => {
  const socket = "/var/run/postgresql reporting";
  const read = (value: string, environment: Record<string, string | undefined>) =>
    reportingConnectionUrl(value, "DEFILLAMA_READ_DATABASE_URL", environment);
  assert.equal(read(socket, {}), socket);
  assert.throws(() => read(socket, managed), /PostgreSQL URL/);
  assert.throws(() => read(socket, unconfigured), /PostgreSQL URL/);
  const url = managedUrl("report_reader", "reporting");
  assert.throws(() => read(url.replace("verify-full", "require"), {}), /sslmode=verify-full/);
  for (const host of [managedHost, "dpg-example-a", "DPG-EXAMPLE-A.", "dpg-example-a.oregon-postgres.render.com."]) {
    assert.throws(() => read(url.replace(managedHost, host), unconfigured), /BLAST_RENDER_POSTGRES_HOST/);
    assert.throws(() => read(`${url.replace(managedHost, "fixture.test")}&host=${host}`, {}), /URL authority/);
  }
});
