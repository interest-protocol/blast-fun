import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const WORKERS = join(ROOT, "apps/workers");
const START = "/app/apps/workers/start.sh";
const START_SCRIPT = join(WORKERS, "start.sh");

function deployedWorkers(): string[] {
  const list = spawnSync(START_SCRIPT, ["--list"], { encoding: "utf8", timeout: 30_000 });
  assert.equal(list.status, 0, list.stderr);
  return list.stdout.trim().split("\n");
}

type LockEntry = Readonly<{
  resolved?: string;
  link?: boolean;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}>;

/** The lockfile paths of the packages `npm ci --omit=dev --workspace @blast/workers` installs, or more: optional ones count. */
function installedPackages(): Set<string> {
  const { packages } = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")) as { packages: Record<string, LockEntry> };
  const installed = new Set<string>();
  const queue = ["apps/workers"];
  for (const owner of queue) {
    const { dependencies, optionalDependencies, peerDependencies } = packages[owner]!;
    for (const name of Object.keys({ ...dependencies, ...optionalDependencies, ...peerDependencies })) {
      // Node looks in the owner's own node_modules, then in each folder above it.
      const folders = owner.split("/").map((_, depth, parts) => `${parts.slice(0, parts.length - depth).join("/")}/`);
      const found = [...folders, ""].map((folder) => `${folder}node_modules/${name}`).find((path) => packages[path]);
      const path = found && (packages[found]!.link ? packages[found]!.resolved! : found);
      if (!path || installed.has(path)) continue;
      installed.add(path);
      queue.push(path);
    }
  }
  return installed;
}

/** What the image copies from the repository. */
function imageSources(): string[] {
  const dockerfile = readFileSync(join(WORKERS, "Dockerfile"), "utf8");
  return [...dockerfile.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((match) => match[1]!.split(" "));
}

/** Listed, so that they can be rehearsed, but not on Render: each waits for the owner's yes. */
const NOT_DEPLOYED = ["app-stops"];

test("every Render worker service starts a listed worker, every listed worker has a service, and start.sh refuses unknown names", () => {
  assert.ok(statSync(START_SCRIPT).mode & 0o111, "start.sh is executable");
  const blueprint = readFileSync(join(ROOT, "render.yaml"), "utf8");
  const started = [...blueprint.matchAll(new RegExp(`dockerCommand: ${START} (\\S+)$`, "gm"))].map((match) => match[1]!);
  assert.deepEqual([...started, ...NOT_DEPLOYED].sort(), deployedWorkers().sort());

  const usage = spawnSync(START_SCRIPT, ["nope"], { encoding: "utf8", timeout: 30_000 });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /"metric":"worker\.config_error"/);
});

test("the image is pinned, installs without devDependencies, runs as a non-root user in UTC, and copies only files allowed in its build context", () => {
  const dockerfile = readFileSync(join(WORKERS, "Dockerfile"), "utf8");
  assert.match(dockerfile, /^FROM node:24[.0-9]*-[a-z]+-slim@sha256:[0-9a-f]{64}$/m);
  assert.match(dockerfile, /npm ci --omit=dev/);
  // Only the workers' workspace installs; apps/web/package.json is there for npm ci's
  // lockfile check alone, and the same RUN deletes it, so the image has no apps/web.
  assert.match(dockerfile, /^RUN npm ci --omit=dev [^\n]*--workspace @blast\/workers \\\n {4}&& rm -rf apps\/web \\$/m);
  assert.match(dockerfile, /^USER node$/m);
  assert.match(dockerfile, /TZ=UTC/);
  assert.match(dockerfile, new RegExp(`^CMD \\["${START}"\\]$`, "m"));
  const ignore = readFileSync(join(WORKERS, "Dockerfile.dockerignore"), "utf8").split("\n");
  const sources = imageSources();
  assert.ok(sources.length >= 8);
  for (const source of sources) {
    assert.ok(existsSync(join(ROOT, source)), `${source} exists`);
    assert.ok(ignore.includes(`!${source}`), `${source} is in the build context`);
  }
  // npm ci reads every vendored tarball the lockfile resolves, so the image must copy each one's directory.
  const lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")) as {
    packages: Record<string, { resolved?: string }>;
  };
  const tarballs = Object.values(lock.packages).flatMap(({ resolved }) => resolved?.startsWith("file:vendor/") ? [resolved.slice("file:".length)] : []);
  assert.ok(tarballs.some((tarball) => tarball.startsWith("vendor/zod-v3/")), "the lockfile includes vendored Zod");
  for (const tarball of tarballs) {
    assert.ok(sources.some((source) => source.endsWith("/") && tarball.startsWith(source)), `${tarball} is copied before npm ci`);
  }
});

/** Record the Node PID and loaded module URLs in the file named by WORKER_TRACE_OUT. */
const TRACE_HOOK = `data:text/javascript,${encodeURIComponent(`
import { registerHooks } from "node:module";
import { appendFileSync } from "node:fs";
appendFileSync(process.env.WORKER_TRACE_OUT, process.pid + "\\n");
registerHooks({ load(url, context, nextLoad) { appendFileSync(process.env.WORKER_TRACE_OUT, url + "\\n"); return nextLoad(url, context); } });
`)}`;

/** The main module each process name must start, and no other worker's. */
const WORKER_MAINS: Readonly<Record<string, string>> = {
  "blast-keeper": "modules/blast-keeper-worker/main.ts",
  "vault-rewards": "modules/vault-rewards/main.ts",
  "rewards-planner": "modules/rewards-planner/main.ts",
  "vault-buyback": "modules/vault-buyback/main.ts",
  "app-stops": "modules/app-stops/main.ts",
  social: "modules/social/worker/main.ts",
};

test("each worker loads only its own main module, only files the image copies and packages it installs, and no .tsx module", () => {
  const sources = imageSources();
  const installed = installedPackages();
  const out = mkdtempSync(join(tmpdir(), "worker-packaging-"));
  try {
    for (const name of deployedWorkers()) {
      const trace = join(out, name);
      const run = spawnSync(START_SCRIPT, [name], {
        cwd: WORKERS,
        encoding: "utf8",
        env: {
          NODE_ENV: "production",
          BLAST_SOCIAL_ENABLED: "true",
          PATH: process.env.PATH,
          NODE_OPTIONS: `--import=${TRACE_HOOK}`,
          WORKER_TRACE_OUT: trace,
        },
        timeout: 60_000,
      });
      assert.equal(run.status, 1, `${name}: ${run.stderr}`);
      assert.match(run.stderr, /"metric":"(?:social\.)?worker\.config_error"/, name);
      const [pid, ...urls] = readFileSync(trace, "utf8").trim().split("\n");
      assert.equal(pid, String(run.pid), `${name} execs Node in the launcher process`);
      assert.ok(urls.length > 20, `${name} loaded its graph`);
      const mains = Object.values(WORKER_MAINS).filter((main) => urls.some((url) => url.endsWith(`/src/${main}`)));
      assert.deepEqual(mains, [WORKER_MAINS[name]], `${name} starts its own worker`);
      assert.deepEqual(urls.filter((url) => url.endsWith(".tsx")), [], name);
      const inImage = (file: string) => !/\.test\.tsx?$/.test(file) && sources.some((source) => file === source || (source.endsWith("/") && file.startsWith(source)));
      const files = urls.filter((url) => url.startsWith("file:") && !url.includes("/node_modules/")).map((url) => relative(ROOT, fileURLToPath(url)));
      assert.deepEqual(files.filter((file) => !inImage(file)), [], `${name} loads files the image does not have`);
      if (name !== "social") assert.deepEqual(urls.filter((url) => /\/node_modules\/@interest-protocol\/blast-(?:util-)?sdk\//.test(url)), [], `${name} loads only the fresh scoped SDK graph`);
      const packages = new Set(
        urls.flatMap((url) => {
          const match = /\/(node_modules\/(?:@[^/]+\/)?[^/]+(?:\/node_modules\/(?:@[^/]+\/)?[^/]+)*)\//.exec(url);
          return match ? [relative(ROOT, fileURLToPath(url.slice(0, match.index + 1 + match[1]!.length)))] : [];
        }),
      );
      assert.deepEqual([...packages].filter((path) => !installed.has(path)), [], `${name} loads packages the image does not install`);
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
