// Checks the nightly `public` backup against a disposable local Postgres.
//
// The risk these tests exist for is a backup role that cannot read a table a
// later migration added. In practice `pg_dump` refuses that table outright, so
// the run dies at the dump; the archive's table count is the second line of
// defence and is not reachable from here, which is why the assertion accepts
// either failure.
//
// `aws` and `curl` are replaced by recorders on PATH, so the test never reaches
// Cloudflare and never needs a credential.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

// The suite owns its database. The name carries this process's pid and the
// port is assigned by Docker, because this host runs several sessions at once
// and a fixed name and port would have one run delete another's database
// mid-test. Only the container this run created is ever removed.
const container = process.env.BACKUP_TEST_CONTAINER ?? `blast-db-backup-selftest-${process.pid}`;
const script = new URL("./backup-public-schema.sh", import.meta.url).pathname;
let port = process.env.BACKUP_TEST_PORT ?? "";

/** Docker is required: without it there is no Postgres 18 and no pg_dump 18. */
function dockerAvailable() {
  const probe = spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { encoding: "utf8" });
  return probe.status === 0;
}
const required = ["mission_control_profiles", "social_notifications", "presale_allowlist_entries"];

/** Roles live in the cluster, not the database, so creation must be idempotent. */
function ensureRole(database, role) {
  sql(
    database,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}')
       THEN CREATE ROLE ${role} LOGIN PASSWORD 'testonly'; END IF; END $$`,
  );
}

function sql(database, statement) {
  return execFileSync(
    "docker",
    ["exec", "-i", container, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-At", "-c", statement],
    { encoding: "utf8" },
  ).trim();
}

/** A PATH directory holding recorders for `aws` and `curl`. */
function makeStubs(root, { awsExit = 0, headSize = null, keyCount = 0 } = {}) {
  const bin = join(root, "bin");
  const log = join(root, "calls.log");
  execFileSync("mkdir", ["-p", bin]);
  // `head-object` must answer with the real byte count, or the upload check
  // fails for the wrong reason. The stub reads it off the file it was given.
  writeFileSync(
    join(bin, "aws"),
    `#!/bin/sh
echo "aws $*" >> ${log}
for a in "$@"; do case "$a" in --query) q=1;; esac; done
case " $* " in
  *" s3api head-object "*)
    ${headSize === null
      ? `size=$(cat ${join(root, "last-upload-size")} 2>/dev/null || echo 0)`
      : `size=${headSize}`}
    echo "$size"; exit 0;;
  *" s3 cp "*)
    src=""
    for a in "$@"; do case "$a" in /*) [ -f "$a" ] && src="$a";; esac; done
    [ -n "$src" ] && wc -c < "$src" | tr -d ' ' > ${join(root, "last-upload-size")}
    case "$src" in
      *.dump) cp "$src" ${join(root, "uploaded.dump")};;
      *latest.json) cp "$src" ${join(root, "uploaded-manifest.json")};;
    esac
    exit ${awsExit};;
  *" s3api list-objects-v2 "*) echo "${keyCount}"; exit 0;;
  # The real CLI exits 1 when a prefix matches nothing, so anything that goes
  # back to "s3 ls" for an absence check will fail its test.
  *" s3 ls "*) exit 1;;
esac
exit 0
`,
    { mode: 0o755 },
  );
  writeFileSync(join(bin, "curl"), `#!/bin/sh\necho "curl $*" >> ${log}\nexit 0\n`, { mode: 0o755 });
  return { bin, log };
}

// The script runs on the Postgres 18 image, as it does on Render: pg_dump must
// be the server's major version, and an older one refuses the connection
// outright. `--network host` reaches the disposable database on loopback.
const image = process.env.BACKUP_TEST_IMAGE ?? "postgres:18-alpine";

function runBackup(parent, { database, user = "postgres", extraEnv = {}, stubs = {} } = {}) {
  const root = mkdtempSync(join(parent, "run-"));
  const { bin, log } = makeStubs(root, stubs);
  const env = {
    // No password in the URL: the script refuses one, and the password travels
    // in the environment so it never reaches argv.
    BACKUP_DATABASE_URL: `postgresql://${user}@127.0.0.1:${port}/${database}`,
    BACKUP_DATABASE_PASSWORD: "testonly",
    BACKUP_R2_BUCKET: "blast-public-backups-test",
    AWS_ENDPOINT_URL_S3: "https://example.invalid",
    AWS_ACCESS_KEY_ID: "test",
    AWS_SECRET_ACCESS_KEY: "test",
    BACKUP_MIN_BYTES: "1024",
    BACKUP_ALERT_WEBHOOK_URL: "https://hooks.invalid/test",
    ...extraEnv,
  };
  const envArgs = Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]);
  const result = spawnSync(
    "docker",
    [
      "run", "--rm", "--network", "host",
      "-v", `${root}:${root}`,
      "-v", `${script}:/script.sh:ro`,
      "-e", `PATH=${bin}:/usr/local/bin:/usr/bin:/bin`,
      ...envArgs,
      image, "sh", "/script.sh",
    ],
    { encoding: "utf8" },
  );
  return { ...result, root, calls: existsSync(log) ? readFileSync(log, "utf8") : "" };
}

describe("public schema backup", { skip: dockerAvailable() ? false : "docker is not available" }, () => {
  const root = mkdtempSync(join(tmpdir(), "blast-backup-test-"));

  before(() => {
    const started = spawnSync("docker", [
      "run", "-d", "--name", container,
      "-e", "POSTGRES_PASSWORD=testonly", "-e", "POSTGRES_DB=testdb",
      "-p", "127.0.0.1::5432", image,
    ], { encoding: "utf8" });
    assert.equal(started.status, 0, `could not start the disposable database: ${started.stderr}`);
    if (!port) {
      const mapped = execFileSync("docker", ["port", container, "5432/tcp"], { encoding: "utf8" });
      port = mapped.trim().split("\n")[0].split(":").pop();
      assert.match(port, /^\d+$/, `could not read the mapped port from "${mapped}"`);
    }
    // `pg_isready` answers yes to the temporary server initdb runs, which then
    // shuts down. Wait for a real query to succeed twice instead.
    let streak = 0;
    for (let attempt = 0; attempt < 45 && streak < 2; attempt += 1) {
      execFileSync("sleep", ["1"]);
      const probe = spawnSync("docker", [
        "exec", container, "psql", "-U", "postgres", "-d", "testdb", "-q", "-c", "select 1",
      ], { encoding: "utf8" });
      streak = probe.status === 0 ? streak + 1 : 0;
    }
    assert.equal(streak, 2, "the disposable database never became ready");

    sql("postgres", "DROP DATABASE IF EXISTS backup_ok");
    sql("postgres", "CREATE DATABASE backup_ok");
    // Enough rows that a compressed custom archive clears the 1 KiB test floor.
    const tables = [...required, "social_accounts", "social_follows"];
    for (const table of tables) {
      sql("backup_ok", `CREATE TABLE ${table} (id bigserial primary key, payload text)`);
      sql(
        "backup_ok",
        `INSERT INTO ${table} (payload) SELECT repeat(md5(g::text), 20) FROM generate_series(1, 2000) g`,
      );
    }
    // The whole verification rests on an empty table still producing a
    // TABLE DATA entry, and on views and sequences producing none. Production
    // has both, so the fixture carries both.
    sql("backup_ok", "CREATE TABLE social_whys (id bigserial primary key, body text)");
    sql("backup_ok", "CREATE VIEW social_why_counts AS SELECT count(*) AS n FROM social_whys");
    // Production has `public.social_feed_entries` selecting from
    // `chain_read_v1`. A --schema=public archive cannot recreate that, so the
    // fixture reproduces the shape and the restore test has to cope with it.
    sql("backup_ok", "CREATE SCHEMA IF NOT EXISTS chain_read_v1");
    sql("backup_ok", "CREATE TABLE chain_read_v1.activity (id bigserial primary key, kind text)");
    sql("backup_ok", "CREATE VIEW social_feed_entries AS SELECT id, kind FROM chain_read_v1.activity");
    sql("backup_ok", "CREATE SEQUENCE social_why_seq");
    sql("backup_ok", "CREATE EXTENSION IF NOT EXISTS pg_trgm");
    // A real trigram index, so the restore test proves why the extension has
    // to exist before the archive's indexes are built.
    sql("backup_ok", "CREATE INDEX social_whys_body_trgm ON social_whys USING gin (body gin_trgm_ops)");
    ensureRole("backup_ok", "backup_reader");
    sql("backup_ok", "GRANT pg_read_all_data TO backup_reader");
    // Production grants on that view (migration 0055). The grant entry survives
    // filtering the view itself out of the table of contents, so a restore that
    // keeps grants fails on it unless it is moved out too.
    sql("backup_ok", "GRANT SELECT ON social_feed_entries TO backup_reader");
  });

  after(() => {
    spawnSync("docker", ["rm", "-f", container], { encoding: "utf8" });
    rmSync(root, { recursive: true, force: true });
  });

  it("dumps every public table, verifies the archive and uploads it", () => {
    const run = runBackup(root, { database: "backup_ok" });
    assert.equal(run.status, 0, `expected success, got:\n${run.stdout}\n${run.stderr}`);

    const expected = Number(
      sql(
        "backup_ok",
        "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'",
      ),
    );
    assert.ok(expected >= 5, "fixture should have the tables it created");
    assert.match(run.stdout, new RegExp(`archive carries data for ${expected} tables`));
    assert.match(run.stdout, /upload verified/);
    assert.match(run.stdout, /backup complete/);

    // The archive, the manifest and nothing else.
    assert.match(run.calls, /s3 cp .*\.dump s3:\/\/blast-public-backups-test\/daily\//);
    assert.match(run.calls, /s3api head-object/);
    assert.match(run.calls, /s3 cp .*latest\.json s3:\/\/blast-public-backups-test\/latest\.json/);
    // Nothing was there for yesterday, so it said a night was missed.
    assert.match(run.calls, /a night was missed or a run died part-way/);
    // The completion marker is written last, after the manifest.
    assert.match(run.calls, /s3 cp .*latest\.json s3:\/\/blast-public-backups-test\/completed\/\d{4}-\d{2}-\d{2}\.json/);
  });

  it("produces an archive that really restores", () => {
    const run = runBackup(root, { database: "backup_ok" });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    const archive = join(run.root, "uploaded.dump");
    const sourceTableCount = sql(
      "backup_ok",
      "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'",
    );
    assert.ok(existsSync(archive), "the stub should have captured the uploaded archive");

    sql("postgres", "DROP DATABASE IF EXISTS backup_restored");
    sql("postgres", "CREATE DATABASE backup_restored");
    try {
      // The archive carries `CREATE SCHEMA public`, which collides with the one
      // every new database already has, and its trigram indexes need pg_trgm to
      // exist before they are built. So: install the extension into the
      // existing public schema, then restore with that one schema entry
      // filtered out of the table of contents. The runbook says the same.
      // Everything the restore needs comes out of the manifest, so this is
      // the documented procedure rather than a copy of it.
      const manifest = JSON.parse(readFileSync(join(run.root, "uploaded-manifest.json"), "utf8"));
      assert.equal(manifest.schema, "public");
      assert.equal(Number(manifest.tables), Number(sourceTableCount));
      assert.match(manifest.extensions, /pg_trgm@public/);
      // The cross-schema view must be reported, or an operator would not know
      // to skip it and --single-transaction would roll the whole restore back.
      assert.match(manifest.crossSchemaViews, /social_feed_entries/);
      assert.match(manifest.rowCounts, /mission_control_profiles=\d+/);

      for (const extension of manifest.extensions.split(",")) {
        const [name, schema] = extension.split("@");
        if (schema === "public") sql("backup_restored", `CREATE EXTENSION IF NOT EXISTS ${name} WITH SCHEMA public`);
      }

      const skipped = manifest.crossSchemaViews ? manifest.crossSchemaViews.split(",") : [];
      const toc = join(run.root, "toc.txt");
      const listing = execFileSync("docker", [
        "run", "--rm", "-v", `${archive}:/restore.dump:ro`, image,
        "pg_restore", "--list", "/restore.dump",
      ], { encoding: "utf8" });
      assert.match(listing, / SCHEMA - public /, "the archive should contain the schema entry");
      assert.match(listing, / VIEW public social_feed_entries /, "the cross-schema view should be in the archive");
      const keep = listing.split("\n").filter((line) => {
        if (/ SCHEMA - public /.test(line)) return false;
        return !skipped.some((view) => line.includes(` VIEW public ${view} `));
      });
      writeFileSync(toc, keep.join("\n"));

      execFileSync("docker", [
        "run", "--rm", "--network", "host",
        "-v", `${archive}:/restore.dump:ro`, "-v", `${toc}:/toc.txt:ro`,
        image, "pg_restore",
        "--dbname", `postgresql://postgres:testonly@127.0.0.1:${port}/backup_restored`,
        "--no-owner", "--no-privileges", "--single-transaction",
        "--use-list", "/toc.txt", "/restore.dump",
      ], { encoding: "utf8" });

      const before = sql("backup_ok", "SELECT count(*) FROM mission_control_profiles");
      const after = sql("backup_restored", "SELECT count(*) FROM mission_control_profiles");
      assert.equal(after, before, "restored row count should match the source");
      assert.ok(Number(after) > 0, "the fixture should not be empty");

      const countTables = (database) =>
        sql(
          database,
          "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'",
        );
      assert.equal(countTables("backup_restored"), countTables("backup_ok"), "every table should come back");
    } finally {
      sql("postgres", "DROP DATABASE IF EXISTS backup_restored");
    }
  });

  it("restores over a database with owners and grants kept", () => {
    const run = runBackup(root, { database: "backup_ok" });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    const archive = join(run.root, "uploaded.dump");
    const manifest = JSON.parse(readFileSync(join(run.root, "uploaded-manifest.json"), "utf8"));

    // The roles come from the manifest, not from a list typed into the runbook.
    assert.match(manifest.roles, /backup_reader/);
    assert.match(manifest.roles, /postgres/);
    assert.match(manifest.crossSchemaViews, /social_feed_entries/);

    sql("postgres", "DROP DATABASE IF EXISTS backup_owned");
    sql("postgres", "CREATE DATABASE backup_owned");
    try {
      for (const role of manifest.roles.split(",")) ensureRole("backup_owned", role);
      sql("backup_owned", "CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public");

      const listing = execFileSync("docker", [
        "run", "--rm", "-v", `${archive}:/restore.dump:ro`, image,
        "pg_restore", "--list", "/restore.dump",
      ], { encoding: "utf8" });
      // The grant on the skipped view is a separate entry from the view.
      assert.match(listing, /ACL public TABLE social_feed_entries/);

      const skipped = manifest.crossSchemaViews.split(",");
      const owned = (line) => {
        if (/ SCHEMA - public /.test(line)) return "drop";
        const tokens = line.split(/\s+/);
        return skipped.some((view) => tokens.includes(view)) ? "views" : "keep";
      };
      const lines = listing.split("\n");
      const toc = join(run.root, "toc-owned.txt");
      writeFileSync(toc, lines.filter((l) => owned(l) === "keep").join("\n"));
      // Everything about the skipped views, kept for a second pass.
      const views = lines.filter((l) => owned(l) === "views");
      assert.ok(views.some((l) => / VIEW public social_feed_entries /.test(l)));
      assert.ok(views.some((l) => /ACL public TABLE social_feed_entries/.test(l)));

      // No --no-owner and no --no-privileges: this is the recovery path.
      execFileSync("docker", [
        "run", "--rm", "--network", "host",
        "-v", `${archive}:/restore.dump:ro`, "-v", `${toc}:/toc.txt:ro`,
        image, "pg_restore",
        "--dbname", `postgresql://postgres:testonly@127.0.0.1:${port}/backup_owned`,
        "--single-transaction", "--use-list", "/toc.txt", "/restore.dump",
      ], { encoding: "utf8" });

      const before = sql("backup_ok", "SELECT count(*) FROM mission_control_profiles");
      const after = sql("backup_owned", "SELECT count(*) FROM mission_control_profiles");
      assert.equal(after, before);
      // The grant really came back, which is the point of this path.
      const granted = sql("backup_owned", "SELECT has_table_privilege('backup_reader', 'public.mission_control_profiles', 'SELECT')");
      assert.equal(granted, "t");
    } finally {
      sql("postgres", "DROP DATABASE IF EXISTS backup_owned");
    }
  });

  it("refuses the run when the backup role cannot read every table", () => {
    sql("postgres", "DROP DATABASE IF EXISTS backup_partial");
    sql("postgres", "CREATE DATABASE backup_partial");
    try {
      for (const table of [...required, "social_accounts"]) {
        sql("backup_partial", `CREATE TABLE ${table} (id bigserial primary key, payload text)`);
        sql(
          "backup_partial",
          `INSERT INTO ${table} (payload) SELECT repeat(md5(g::text), 20) FROM generate_series(1, 2000) g`,
        );
      }
      // The table a later migration added, which the backup role was never
      // granted. This is the failure that would otherwise lose people's data.
      sql("backup_partial", "CREATE TABLE social_whys (id bigserial primary key, body text)");
      sql("backup_partial", "INSERT INTO social_whys (body) SELECT md5(g::text) FROM generate_series(1, 50) g");
      ensureRole("backup_partial", "partial_reader");
      sql("backup_partial", "GRANT USAGE ON SCHEMA public TO partial_reader");
      for (const table of [...required, "social_accounts"]) {
        sql("backup_partial", `GRANT SELECT ON ${table} TO partial_reader`);
      }

      const run = runBackup(root, { database: "backup_partial", user: "partial_reader" });

      // pg_dump refuses the unreadable table rather than skipping it, so the
      // run dies at the dump. Either way it must not be called a success and
      // must not upload a partial archive.
      assert.notEqual(run.status, 0, `expected failure, got:\n${run.stdout}\n${run.stderr}`);
      assert.match(run.stdout, /FAILED: (pg_dump exited non-zero|.*dump is incomplete)/);
      assert.match(run.stderr, /permission denied for table social_whys/);
      assert.match(run.calls, /hooks\.invalid/, "it should have alerted");
      assert.doesNotMatch(run.calls, /s3 cp/, "it must not upload a partial archive");
    } finally {
      sql("postgres", "DROP DATABASE IF EXISTS backup_partial");
    }
  });

  it("removes a short object from R2 rather than leaving it to look like a backup", () => {
    const run = runBackup(root, { database: "backup_ok", stubs: { headSize: 123 } });
    assert.notEqual(run.status, 0);
    assert.match(run.stdout, /R2 held 123 bytes but the archive is \d+; the object was removed/);
    assert.match(run.calls, /s3 rm s3:\/\/blast-public-backups-test\/daily\//, "the bad object should be deleted");
    // It never claimed success and never wrote the manifest.
    assert.doesNotMatch(run.stdout, /backup complete/);
    assert.doesNotMatch(run.calls, /latest\.json/);
    assert.doesNotMatch(run.calls, /completed\//, "no completion marker for a failed run");
  });

  it("fails when the upload itself fails", () => {
    const run = runBackup(root, { database: "backup_ok", stubs: { awsExit: 3 } });
    assert.notEqual(run.status, 0);
    assert.match(run.stdout, /FAILED: upload to R2 failed/);
    assert.doesNotMatch(run.stdout, /upload verified/);
    assert.match(run.calls, /hooks\.invalid/);
  });

  it("refuses a dump below the size floor", () => {
    const run = runBackup(root, { database: "backup_ok", extraEnv: { BACKUP_MIN_BYTES: "999999999" } });
    assert.notEqual(run.status, 0);
    assert.match(run.stdout, /below the 999999999 floor/);
    assert.doesNotMatch(run.calls, /s3 cp/);
  });

  it("requires every credential variable", () => {
    const run = runBackup(root, { database: "backup_ok", extraEnv: { BACKUP_R2_BUCKET: "" } });
    assert.notEqual(run.status, 0);
    assert.match(run.stdout, /missing required variable BACKUP_R2_BUCKET/);
  });
});
