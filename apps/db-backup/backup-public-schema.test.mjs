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
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";

// The suite owns its database. The name carries this process's pid and the
// port is assigned by Docker, because this host runs several sessions at once
// and a fixed name and port would have one run delete another's database
// mid-test.
//
// Removal goes by the container id that `docker run` returned, never by name.
// A name is a request; an id is proof this run created the thing it is about
// to delete. If the name is already taken, `docker run` fails and there is no
// id, so teardown touches nothing.
const containerName = process.env.BACKUP_TEST_CONTAINER ?? `blast-db-backup-selftest-${process.pid}`;
// fileURLToPath, not .pathname: in a checkout whose path holds a space,
// .pathname keeps the percent-encoding and Docker binds a mount that does not
// exist, so the whole Docker suite fails for a reason that has nothing to do
// with the backup.
const script = fileURLToPath(new URL("./backup-public-schema.sh", import.meta.url));
// Empty means "let Docker choose and read it back". A value means the caller
// wants that host port, so it has to be published explicitly -- otherwise the
// fixture listens on a random port and the script dials the configured one.
let port = process.env.BACKUP_TEST_PORT ?? "";
const publish = port ? `127.0.0.1:${port}:5432` : "127.0.0.1::5432";
// Set by before() from the id docker returns; the only container ever removed.
let containerId = "";

/** Docker is required: without it there is no Postgres 18 and no pg_dump 18. */
function dockerAvailable() {
  const probe = spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { encoding: "utf8" });
  return probe.status === 0;
}
const required = ["mission_control_profiles", "social_notifications", "presale_allowlist_entries"];

/**
 * Roles live in the cluster, not the database, so creation must be idempotent.
 * `role` is an identifier as the manifest gives it, which for a name needing
 * quoting is `"Odd Role"` -- quotes included. That spelling is right for
 * CREATE ROLE and wrong for a pg_roles lookup, so the lookup gets the bare
 * name. The runbook has the operator paste the same list, so it has to work.
 */
function ensureRole(database, role, inContainer = containerId) {
  const bare = role.startsWith('"') ? role.slice(1, -1).replace(/""/g, '"') : role;
  sql(
    database,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${bare.replace(/'/g, "''")}')
       THEN CREATE ROLE ${role} LOGIN PASSWORD 'testonly'; END IF; END $$`,
    inContainer,
  );
}

function sql(database, statement, inContainer = containerId) {
  return execFileSync(
    "docker",
    ["exec", "-i", inContainer, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-At", "-c", statement],
    { encoding: "utf8" },
  ).trim();
}

/** Waits for a real query, because pg_isready answers yes to initdb's server. */
function waitForPostgres(name) {
  let streak = 0;
  for (let attempt = 0; attempt < 45 && streak < 2; attempt += 1) {
    execFileSync("sleep", ["1"]);
    const probe = spawnSync("docker", [
      "exec", name, "psql", "-U", "postgres", "-d", "testdb", "-q", "-c", "select 1",
    ], { encoding: "utf8" });
    streak = probe.status === 0 ? streak + 1 : 0;
  }
  return streak === 2;
}

/**
 * A second cluster, so a role the manifest failed to list is actually missing.
 * Roles live in the cluster, not the database, so restoring into the cluster
 * that produced the dump can never catch an incomplete role list.
 */
function withFreshCluster(run) {
  const started = spawnSync("docker", [
    "run", "-d", "--name", `blast-db-backup-restore-${process.pid}`,
    "-e", "POSTGRES_PASSWORD=testonly", "-e", "POSTGRES_DB=testdb",
    "-p", "127.0.0.1::5432", image,
  ], { encoding: "utf8" });
  const id = started.stdout.trim();
  if (started.status !== 0) {
    if (/^[0-9a-f]{12,}$/.test(id)) spawnSync("docker", ["rm", "-f", id], { encoding: "utf8" });
    assert.fail(`could not start the restore cluster: ${started.stderr}`);
  }
  assert.match(id, /^[0-9a-f]{12,}$/, `docker did not return a container id: ${started.stdout}`);
  try {
    assert.ok(waitForPostgres(id), "the restore cluster never became ready");
    const mapped = execFileSync("docker", ["port", id, "5432/tcp"], { encoding: "utf8" });
    return run({ name: id, port: mapped.trim().split("\n")[0].split(":").pop() });
  } finally {
    spawnSync("docker", ["rm", "-f", id], { encoding: "utf8" });
  }
}

// Keys the prune has to judge. Each one exists to separate ONE guard from
// every other guard, because a key that several guards reject cannot show
// which of them is doing the work -- an earlier version of this fixture passed
// with the ownership filter deleted, since its foreign key was also rejected
// by the date parse.
//
//   old       far past any cutoff             -> deleted
//   day31     one day past the 30-day line    -> deleted  (pins the arithmetic)
//   day30     exactly ON the cutoff date      -> kept     (pins `-lt` against
//                                                          `-le`: 30 days
//                                                          means the object 30
//                                                          days old survives)
//   day29     one day inside it               -> kept     (pins it from below)
//   sibling   OUR name plus .sha256, old      -> kept     (pins the "*.dump"
//                                                          filter on its own:
//                                                          its date parses)
//   shortDate all digits but four of them     -> kept     (pins the 8-digit
//                                                          check: nothing else
//                                                          rejects it)
//   undated   our name, no date at all        -> kept
//   foreign   not ours at all                 -> kept
//   prefixed  our name with something in front -> kept     (a substring test
//                                                          would delete it:
//                                                          it holds our name
//                                                          and a valid date)
//   nestedDir our exact filename, wrong folder -> kept     (pins the YYYY/MM
//                                                          layout, which is
//                                                          the only thing
//                                                          rejecting it)
//   weekly180 100 days old, under weekly/     -> kept     (would die on a
//                                                          30-day window, so
//                                                          it pins weekly/ to
//                                                          BACKUP_WEEKLY_DAYS)
//   weekly400 400 days old, under weekly/     -> deleted  (so the weekly prune
//                                                          is proved to run)
const stamp = (date) =>
  `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}`;
const daysAgo = (n) => new Date(Date.now() - n * 86400_000);
const dailyKey = (n) => {
  const d = daysAgo(n);
  return `daily/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/blast-public-${stamp(d)}T000000Z.dump`;
};
const pruneKeys = {
  old: "daily/2020/01/blast-public-20200101T000000Z.dump",
  day31: dailyKey(31),
  day30: dailyKey(30),
  day29: dailyKey(29),
  sibling: "daily/2020/01/blast-public-20200101T000000Z.dump.sha256",
  shortDate: "daily/2020/01/blast-public-2020T000000Z.dump",
  undated: "daily/2020/01/blast-public-whenever.dump",
  foreign: "daily/2020/01/someone-elses-notes.txt",
  prefixedName: "daily/2020/01/manual-blast-public-20200101T000000Z.dump",
  nestedDir: "daily/manual/blast-public-20200101T000000Z.dump",
  weekly180: `weekly/blast-public-${stamp(daysAgo(100))}T000000Z.dump`,
  weekly400: `weekly/blast-public-${stamp(daysAgo(400))}T000000Z.dump`,
};

/** A PATH directory holding recorders for `aws` and `curl`. */
function makeStubs(root, { awsExit = 0, headSize = null, markerPresent = false, pruneOverflow = false } = {}) {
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
    # R2 does not implement GetObjectTagging, and a server-side s3 cp asks
    # for the source object's tags unless told not to. The real bucket answers
    # NotImplemented and the run dies after the daily copy has landed, with no
    # completion marker. Reproduced here so the flag cannot be dropped.
    case " $* " in
      *" s3://"*"/weekly/"*)
        case " $* " in
          *" --copy-props none "*) ;;
          *) echo "An error occurred (NotImplemented) when calling the GetObjectTagging operation" >&2
             exit 1;;
        esac;;
    esac
    src=""
    for a in "$@"; do case "$a" in /*) [ -f "$a" ] && src="$a";; esac; done
    [ -n "$src" ] && wc -c < "$src" | tr -d ' ' > ${join(root, "last-upload-size")}
    case "$src" in
      *.dump) cp "$src" ${join(root, "uploaded.dump")};;
      *manifest.json) cp "$src" ${join(root, "uploaded-manifest.json")};;
    esac
    exit ${awsExit};;
  # The real call exits 0 whether or not the prefix matched, and prints the
  # matching keys. KeyCount is deliberately not used.
  *" s3api list-objects-v2 "*)
    prefix=""; want_query=0; prev=""
    for a in "$@"; do
      [ "$prev" = "--prefix" ] && prefix="$a"
      [ "$a" = "--query" ] && want_query=1
      prev="$a"
    done
    keys=""
    case "$prefix" in
      daily/) ${pruneOverflow
        ? 'keys="' + [1, 2, 3, 4, 5].map((n) => `daily/2020/0${n}/blast-public-20200${n}01T000000Z.dump`).join("	") + '"'
        : 'keys="' + [pruneKeys.old, pruneKeys.day31, pruneKeys.day30, pruneKeys.day29, pruneKeys.sibling, pruneKeys.shortDate, pruneKeys.undated, pruneKeys.foreign, pruneKeys.prefixedName, pruneKeys.nestedDir].join("	") + '"'};;
      weekly/) keys="${pruneKeys.weekly180}	${pruneKeys.weekly400}";;
      completed/*) ${markerPresent ? 'keys="$prefix"' : 'keys=""'};;
    esac
    if [ "$want_query" = 1 ]; then
      # --query Contents[].Key prints keys and nothing else, and the literal
      # "None" when there are none.
      if [ -n "$keys" ]; then printf '%s\n' "$keys"; else echo "None"; fi
    else
      # Without --query the real CLI prints the request's own Prefix back as
      # part of the row. Anything that searches this output for the key it
      # asked about finds it whether or not the object exists -- which is
      # exactly the bug the first real run hit. Reproduced here so that
      # dropping --query fails the suite instead of shipping.
      printf 'None\tNone\t%s\tNone\n' "$prefix"
    fi
    exit 0;;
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
      "run", "-d", "--name", containerName,
      "-e", "POSTGRES_PASSWORD=testonly", "-e", "POSTGRES_DB=testdb",
      "-p", publish, image,
    ], { encoding: "utf8" });
    // Read the id BEFORE judging the status: a failed `docker run -d` can still
    // have created the container and printed its id, and a container nobody
    // removes then blocks every later run under the same name.
    containerId = started.stdout.trim();
    if (started.status !== 0) {
      if (/^[0-9a-f]{12,}$/.test(containerId)) {
        spawnSync("docker", ["rm", "-f", containerId], { encoding: "utf8" });
      }
      assert.fail(`could not start the disposable database: ${started.stderr}`);
    }
    assert.match(containerId, /^[0-9a-f]{12,}$/, `docker did not return a container id: ${started.stdout}`);
    if (!port) {
      const mapped = execFileSync("docker", ["port", containerId, "5432/tcp"], { encoding: "utf8" });
      port = mapped.trim().split("\n")[0].split(":").pop();
      assert.match(port, /^\d+$/, `could not read the mapped port from "${mapped}"`);
    }
    assert.ok(waitForPostgres(containerId), "the disposable database never became ready");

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
    // A role with no blanket read, so a restored grant is the only way it can
    // hold this privilege. backup_reader has pg_read_all_data and would pass
    // whether or not the grant came back.
    ensureRole("backup_ok", "feed_viewer");
    sql("backup_ok", "GRANT SELECT ON mission_control_profiles TO feed_viewer");

    // A role that reaches public ONLY through ALTER DEFAULT PRIVILEGES: it
    // owns nothing and is granted nothing, so it appears in pg_default_acl and
    // nowhere else. pg_dump emits the statement, and the restore needs the role
    // to exist. Production has exactly this shape -- it is how neon_superuser
    // got in, and leaving it out took the real role count from 9 to 10.
    ensureRole("backup_ok", "defacl_only");
    sql(
      "backup_ok",
      "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO defacl_only",
    );

    // A name that needs quoting, so the manifest is only valid JSON if the
    // values are encoded rather than pasted between quotes.
    ensureRole("backup_ok", '"Odd Role"');
    sql("backup_ok", 'GRANT SELECT ON social_accounts TO "Odd Role"');
  });

  after(() => {
    if (containerId) spawnSync("docker", ["rm", "-f", containerId], { encoding: "utf8" });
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
    assert.match(run.calls, /s3 cp .*manifest\.json s3:\/\/blast-public-backups-test\/latest\.json/);
    // Nothing was there for yesterday, so it said a night was missed.
    assert.match(run.calls, /a night was missed or a run died part-way/);

    // The completion marker comes before the latest.json pointer. If the
    // pointer went first, a run that died in between would leave latest.json
    // naming an archive no marker vouches for -- which is the thing the marker
    // exists to prevent. Order, not presence: presence passes either way.
    const markerAt = run.calls.search(/s3 cp \S+ s3:\/\/blast-public-backups-test\/completed\//);
    const pointerAt = run.calls.search(/s3 cp \S+ s3:\/\/blast-public-backups-test\/latest\.json/);
    assert.ok(markerAt >= 0, `no completion marker was written:\n${run.calls}`);
    assert.ok(pointerAt >= 0, `no latest.json pointer was written:\n${run.calls}`);
    assert.ok(
      markerAt < pointerAt,
      `the marker must be written before the pointer, got:\n${run.calls}`,
    );

    // Retention. The job deletes its own old objects, because an R2 lifecycle
    // rule needs a token it does not hold. This is the only step that destroys
    // anything, so every case is asserted, the ones it must NOT touch included.
    // `s3 rm` is matched to the end of the argument, so the key and its
    // `.sha256` sibling cannot be confused for one another.
    const removed = (key) =>
      new RegExp(`s3 rm s3://blast-public-backups-test/${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`).test(run.calls);
    assert.ok(removed(pruneKeys.old), `the 2020 daily should have been pruned:\n${run.calls}`);
    assert.ok(removed(pruneKeys.day31), "a daily one day past the window must go");
    assert.ok(!removed(pruneKeys.day30), "a 30-day window keeps the object exactly 30 days old");
    assert.ok(!removed(pruneKeys.day29), "a daily one day inside the window must stay");
    assert.ok(!removed(pruneKeys.sibling), "a .sha256 sibling is not ours to delete, even dated 2020");
    assert.ok(!removed(pruneKeys.shortDate), "a four-digit stamp is not a YYYYMMDD date");
    assert.ok(!removed(pruneKeys.undated), "a key with no readable date must be left alone");
    assert.ok(!removed(pruneKeys.foreign), "an object this job did not write must be left alone");
    assert.ok(
      !removed(pruneKeys.prefixedName),
      `a hand-uploaded copy whose name merely contains ours is not ours to delete:\n${run.calls}`,
    );
    assert.ok(
      !removed(pruneKeys.nestedDir),
      `our filename under a folder this job never writes to must be left alone:\n${run.calls}`,
    );
    assert.ok(removed(pruneKeys.weekly400), "a 400-day-old weekly must go");
    assert.ok(!removed(pruneKeys.weekly180), "a 100-day-old weekly is inside the 180-day window");
    assert.ok(!/s3 rm \S*None/.test(run.calls), '"None" must not be treated as a key');
    assert.match(run.calls, /s3api list-objects-v2 --bucket \S+ --prefix daily\//);
    assert.match(run.calls, /s3api list-objects-v2 --bucket \S+ --prefix weekly\//);
    // The marker and the pointer are the two objects a prune must never reach.
    // The missed-night check does list completed/, so the property to hold is
    // that nothing deletes them, not that nothing lists them.
    assert.ok(
      !/s3 rm \S*(completed\/|latest\.json)/.test(run.calls),
      `nothing may delete the marker or the pointer:\n${run.calls}`,
    );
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
      assert.match(manifest.liveRowCountsAfterDump, /mission_control_profiles=\d+/);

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

  it("restores over a fresh cluster with owners and grants kept", () => {
    const run = runBackup(root, { database: "backup_ok" });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    const archive = join(run.root, "uploaded.dump");
    const manifest = JSON.parse(readFileSync(join(run.root, "uploaded-manifest.json"), "utf8"));

    // The roles come from the catalog via the manifest, not from a list typed
    // into the runbook. pg_read_all_data is a predefined role, not one to make.
    const roles = manifest.roles.split(",").filter((role) => !role.startsWith("pg_"));
    assert.ok(roles.includes("feed_viewer"), `roles should include feed_viewer, got ${manifest.roles}`);
    // Granted nothing and owning nothing: it is in pg_default_acl alone, and
    // the restore below fails on the ALTER DEFAULT PRIVILEGES without it.
    assert.ok(
      roles.includes("defacl_only"),
      `roles should include the default-privileges grantee, got ${manifest.roles}`,
    );
    // And the quoted name came through intact. The manifest already parsed, so
    // reaching this line at all is the JSON encoding working.
    assert.ok(
      roles.includes('"Odd Role"'),
      `roles should keep a quoted name quoted, got ${manifest.roles}`,
    );
    assert.match(manifest.crossSchemaViews, /social_feed_entries/);

    withFreshCluster(({ name, port: freshPort }) => {
      sql("postgres", "CREATE DATABASE backup_owned", name);
      // Only what the manifest named. A role it failed to list is genuinely
      // absent here, which is the whole point of a second cluster.
      for (const role of roles) ensureRole("backup_owned", role, name);
      sql("backup_owned", "CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public", name);

      const listing = execFileSync("docker", [
        "run", "--rm", "-v", `${archive}:/restore.dump:ro`, image,
        "pg_restore", "--list", "/restore.dump",
      ], { encoding: "utf8" });
      assert.match(listing, /ACL public TABLE social_feed_entries/);

      // The runbook's own rule: grep -w over the whole line.
      const skipped = manifest.crossSchemaViews.split(",");
      const matchesSkipped = (line) =>
        skipped.some((view) => new RegExp(`\\b${view}\\b`).test(line));
      const lines = listing.split("\n").filter((line) => !/ SCHEMA - public /.test(line));
      const toc = join(run.root, "toc-owned.txt");
      const views = join(run.root, "views-owned.txt");
      writeFileSync(toc, lines.filter((line) => !matchesSkipped(line)).join("\n"));
      writeFileSync(views, lines.filter(matchesSkipped).join("\n"));

      const restore = (list) => execFileSync("docker", [
        "run", "--rm", "--network", "host",
        "-v", `${archive}:/restore.dump:ro`, "-v", `${list}:/list.txt:ro`,
        image, "pg_restore",
        "--dbname", `postgresql://postgres:testonly@127.0.0.1:${freshPort}/backup_owned`,
        "--single-transaction", "--use-list", "/list.txt", "/restore.dump",
      ], { encoding: "utf8" });

      // No --no-owner and no --no-privileges: this is the recovery path, and
      // every GRANT in the archive has to find its role.
      restore(toc);

      assert.equal(
        sql("backup_owned", "SELECT count(*) FROM mission_control_profiles", name),
        sql("backup_ok", "SELECT count(*) FROM mission_control_profiles"),
      );
      // feed_viewer holds no blanket read, so this is only true if the
      // archive's GRANT was restored.
      assert.equal(
        sql("backup_owned", "SELECT has_table_privilege('feed_viewer', 'public.mission_control_profiles', 'SELECT')", name),
        "t",
        "the restored grant should give feed_viewer access",
      );
      // And not to a table nobody granted it, or the assertion above would
      // pass for the wrong reason.
      assert.equal(
        sql("backup_owned", "SELECT has_table_privilege('feed_viewer', 'public.social_notifications', 'SELECT')", name),
        "f",
        "feed_viewer should not reach a table it was never granted",
      );

      // Step 5 of the runbook: the skipped views come back once the schema
      // they read exists.
      sql("backup_owned", "CREATE SCHEMA chain_read_v1", name);
      sql("backup_owned", "CREATE TABLE chain_read_v1.activity (id bigserial primary key, kind text)", name);
      restore(views);
      assert.equal(sql("backup_owned", "SELECT count(*) FROM social_feed_entries", name), "0");
    });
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

  // A day count that is not a plain number is the shortest route to an empty
  // bucket: in POSIX arithmetic a bare word reads as 0, which puts the cutoff
  // at today and makes every older backup a candidate. `30d` is worse -- an
  // arithmetic syntax error aborts the shell mid-prune, after the marker has
  // been written. All of it is refused before the dump starts.
  it("refuses a retention window that is not a plain number of days", () => {
    // Empty is NOT in this list: `${BACKUP_DAILY_DAYS:-30}` treats empty as
    // unset and uses the default, which is what a blank Render variable should
    // do. The next test pins that.
    // 36501 is the first value past the century ceiling. Without a ceiling,
    // `days * 86400` wraps in signed 64-bit arithmetic and a window meant to
    // keep everything puts the cutoff a few hours ago instead, which turns the
    // prune into a delete-almost-everything -- so the ceiling is pinned with
    // the rest of the malformed values, not separately.
    for (const value of ["thirty", "0", "-1", "030", "30d", "1.5", "36501", "213503982334602"]) {
      const run = runBackup(root, {
        database: "backup_ok",
        extraEnv: { BACKUP_DAILY_DAYS: value },
      });
      assert.notEqual(run.status, 0, `BACKUP_DAILY_DAYS=${JSON.stringify(value)} should have been refused`);
      assert.match(
        run.stdout,
        /BACKUP_DAILY_DAYS must (be a whole number of days|not have a leading zero|be at least 7 days|be at most 36500 days)/,
        `BACKUP_DAILY_DAYS=${JSON.stringify(value)} failed for the wrong reason:\n${run.stdout}`,
      );
      // Refused before anything was dumped or uploaded.
      assert.doesNotMatch(run.calls, /s3 cp/);
    }
  });

  it("treats a blank retention window as unset and uses the default", () => {
    const run = runBackup(root, { database: "backup_ok", extraEnv: { BACKUP_DAILY_DAYS: "" } });
    assert.equal(run.status, 0, `a blank value should fall back to 30 days:\n${run.stdout}`);
    assert.match(run.stdout, /daily\/: kept \d+, \d+ removed so far this run \(cutoff \d{8}, 30 days\)/);
  });

  // The cap is the only thing bounding how much a future bug in the date
  // arithmetic could delete in one run, so it is worth pinning. Counted from
  // what the fake aws was actually asked to do, not from the script's own log
  // line: a log line is the script's claim about itself, and two checks here
  // have already been caught claiming something that was not so.
  it("stops deleting at the cap, counted from the calls aws really received", () => {
    const run = runBackup(root, {
      database: "backup_ok",
      extraEnv: { BACKUP_PRUNE_CAP: "3" },
      stubs: { pruneOverflow: true },
    });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    // Every deletion anywhere in the bucket, not just under daily/. The cap is
    // a per-run number, and counting one prefix cannot tell a shared budget
    // from one budget per prefix: five expired daily keys and an expired weekly
    // one, with a cap of 3, is 3 deletions shared and 4 if each prefix gets its
    // own.
    const deletes = (run.calls.match(/s3 rm s3:\/\/blast-public-backups-test\//g) || []).length;
    assert.equal(deletes, 3, `the cap should have stopped the whole run after 3 deletes:\n${run.calls}`);
    assert.match(run.stdout, /stopped pruning daily\/ after 3 deletions in this run/);
    // The expired weekly is deletable on its own -- the 180-day window is long
    // past -- so it surviving is the proof that the daily prune spent the
    // budget the weekly prune then found empty.
    assert.ok(
      !run.calls.includes(`s3 rm s3://blast-public-backups-test/${pruneKeys.weekly400}`),
      `the daily prune used the whole run's budget, so the weekly one had none left:\n${run.calls}`,
    );
    // The cap-specific message has to reach the webhook, not merely the log.
    // `run.stdout.includes("ALERT")` passed here even when the cap branch only
    // logged, because the missed-night check alerts in the same run and the
    // assertion could not tell the two apart.
    const capAlert = run.calls
      .split("\n")
      .filter((line) => line.startsWith("curl ") && line.includes("stopped pruning daily/"));
    assert.equal(
      capAlert.length,
      1,
      `the cap alert must be posted to the webhook, not just logged:\n${run.calls}`,
    );
  });

  // The weekly tail only runs one day in seven, so this is the one branch a
  // weekday run never touches -- which is exactly how it reached production
  // review unexercised and failed on the first Sunday. The ISO day is read
  // from the same image the script runs in, so both agree on what day it is.
  it("writes the weekly copy in a way R2 actually accepts", () => {
    const probe = spawnSync("docker", ["run", "--rm", "--entrypoint", "date", image, "-u", "+%u"], {
      encoding: "utf8",
    });
    assert.equal(probe.status, 0, `could not read the day of week from the image:\n${probe.stderr}`);
    const isoDow = probe.stdout.trim();
    const run = runBackup(root, {
      database: "backup_ok",
      extraEnv: { BACKUP_WEEKLY_DOW: isoDow },
    });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    // Loud rather than silent: if the UTC day flipped between the probe and the
    // run, this fails instead of quietly asserting nothing.
    assert.match(run.stdout, /weekly copy written/, `the weekly branch did not run:\n${run.stdout}`);
    const weekly = run.calls
      .split("\n")
      .filter((line) => line.startsWith("aws ") && line.includes("/weekly/") && line.includes("s3 cp"));
    assert.equal(weekly.length, 1, `expected exactly one weekly copy:\n${run.calls}`);
    assert.match(
      weekly[0],
      /--copy-props none/,
      "the weekly copy must copy bytes only; R2 has no object tagging",
    );
  });

  it("says nothing was missed when yesterday's marker is really there", () => {
    const run = runBackup(root, { database: "backup_ok", stubs: { markerPresent: true } });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, /yesterday's backup completed/);
    assert.doesNotMatch(run.stdout, /a night was missed/);
  });
});
