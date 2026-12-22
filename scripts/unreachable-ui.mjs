// Web files no route can open. A screen that is unhooked but left behind still passes lint and tests, so it gets
// copied from, restyled and reviewed as if traders saw it. `node scripts/unreachable-ui.mjs` lists them.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NEXT_FILE = /^src\/app\/(?!(?:.*\/)?_)(?:.*\/)?(?:(?:page|layout|route|template|default|error|global-error|not-found|loading|sitemap|robots|manifest)|(?:opengraph-image|twitter-image|icon|apple-icon)\d*)\.[jt]sx?$/;
const OTHER_ENTRY = /^(?:src\/(?:proxy|instrumentation|instrumentation-client)\.ts|next\.config\.[mc]?[jt]s|(?:scripts|analytics|loadtest|e2e)\/.*)$/;
/** A spec, unit or browser, checks what traders see; it never makes a file one of those things. */
const TEST = /\.(?:test|spec|testing)\.(?:tsx?|mjs)$|^test\//;
/** The catalog and its data: they show live components and are never what makes one live. */
const CATALOG = /\.example[.-]|\.dev\.tsx$|\/example-|\/kit\/catalog\/|^src\/app\/dev\//;
/** Kept on purpose, each with its reason. Every other file has to earn its place through a route. */
export const KEPT = new Set([
  // Read by tests alone.
  "src/lib/query/test-client.ts",
  "src/components/blast-ui/spacing-ledger.ts",
  "src/components/blast-ui/spacing-scale.ts",
  // The saved-layout route still validates old Blast mode layouts; its codec's tests drive it through this store.
  "src/components/social/blast-mode/workspace/model.ts",
  // Sound effects are off, not gone: `FeelProvider` keeps their saved settings for when they return.
  "src/components/blast-feel/feel-cues.ts",
  "src/components/blast-feel/feel-mount.ts",
  "src/components/blast-feel/feel-synth.ts",
  "src/components/blast-feel/sound-mix.ts",
  "src/components/blast-feel/sound-packs.ts",
]);

const isEntry = (file) => (NEXT_FILE.test(file) || OTHER_ENTRY.test(file)) && !TEST.test(file) && !CATALOG.test(file);

function resolver(known) {
  return (from, specifier) => {
    const target = specifier.startsWith("#web/") ? specifier.slice(5).replace(/^(?!test\/|scripts\/)/, "src/")
      : specifier.startsWith(".") ? path.posix.join(path.posix.dirname(from), specifier) : null;
    if (!target) return null;
    return [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`, `${target}/index.tsx`].find((file) => known.has(file)) ?? null;
  };
}

const TYPE_IMPORT = /\b(?:import|export)\s+type\b[^;"']*?\bfrom\s*["'][^"']+["']/g;
const RUNS = /^export (?:default|async|function|const|let|class|enum)\b/m;

function reachable(sources, textOf) {
  const resolve = resolver(sources);
  const live = new Set([...sources.keys()].filter(isEntry));
  for (const file of live) {
    for (const [, specifier] of textOf(file).matchAll(/["'`]((?:#web\/|\.{1,2}\/)[^"'`\s]+)["'`]/g)) {
      const target = resolve(file, specifier);
      if (target) live.add(target);
    }
  }
  return live;
}

/**
 * `sources`: path in `apps/web` → text. Every quoted project path counts as a use, so `import()`, `new URL(...)`,
 * `composes` and `@import` are all followed; a path only a comment quotes keeps its file, which errs on the safe side.
 * An `import()` of a computed path is not followed: the app has none, and lint and the bundler need a literal too.
 * `import type` keeps a file of types, never one that runs: a component is not used because its props are.
 */
export function unreachableFiles(sources, kept = KEPT) {
  const named = reachable(sources, (file) => sources.get(file));
  const runs = reachable(sources, (file) => sources.get(file).replace(TYPE_IMPORT, ""));
  const live = (file) => runs.has(file) || (named.has(file) && /\.tsx?$/.test(file) && !RUNS.test(sources.get(file)));
  return [...sources.keys()].filter((file) => /^src\/.*\.(?:tsx?|css)$/.test(file)
    && !live(file) && !TEST.test(file) && !CATALOG.test(file) && !kept.has(file)).sort();
}

export function webSources() {
  const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--deduplicate"], { cwd: web, encoding: "utf8", maxBuffer: 1 << 28 }).split("\n");
  const sources = new Map();
  for (const file of files) {
    if (!/\.(?:tsx?|css|m?js|json)$/.test(file)) continue;
    try {
      sources.set(file, readFileSync(path.join(web, file), "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error; // Deleted in the working tree, not yet in the index.
    }
  }
  return sources;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = unreachableFiles(webSources());
  for (const file of files) console.log(`apps/web/${file}`);
  console.log(files.length
    ? `${files.length} web files no route can reach. Delete each with its tests and catalog example, or mount it.`
    : "Every web file is reachable from a route.");
  process.exitCode = files.length ? 1 : 0;
}
