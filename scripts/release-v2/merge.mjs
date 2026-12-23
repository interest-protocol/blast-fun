// Rebuilds the release of the new website: `dev`'s website on `main`'s servers. Rules: ./RULES.md.
// usage: node scripts/release-v2/merge.mjs --dev <sha> [--main <sha>] [--commit] [--plan <file>]
// Without --commit nothing changes: it prints what it would take and what still needs a hand.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closure, isTest, redirectImports, subjectOf } from "./graph.mjs";

const here = import.meta.dirname;
const OWN = "scripts/release-v2/";
const rules = JSON.parse(fs.readFileSync(path.join(here, "rules.json"), "utf8"));
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 30 }).trim();
const sha = (ref) => git("rev-parse", "--verify", `${ref}^{commit}`);

const dev = sha(option("--dev"));
const main = sha(option("--main") ?? "origin/main");
const base = git("merge-base", main, dev);

/** path -> { mode, blob } */
function tree(commit) {
  const files = new Map();
  for (const line of git("ls-tree", "-r", "-z", commit).split("\0")) {
    if (!line) continue;
    const [meta, file] = line.split("\t");
    const [mode, , blob] = meta.split(" ");
    if (!file.startsWith(OWN)) files.set(file, { mode, blob });
  }
  return files;
}
const B = tree(base), M = tree(main), D = tree(dev);

/** Reads many blobs with one git process. */
function readAll(blobs) {
  const list = [...new Set(blobs)];
  const out = spawnSync("git", ["cat-file", "--batch"], { input: list.join("\n") + "\n", maxBuffer: 1 << 30 }).stdout;
  const text = new Map();
  let at = 0;
  for (const blob of list) {
    const end = out.indexOf(10, at);
    const size = Number(out.subarray(at, end).toString().split(" ")[2]);
    text.set(blob, out.subarray(end + 1, end + 1 + size));
    at = end + 1 + size + 1;
  }
  return text;
}
const isCode = (file) => /\.(tsx?|mts|mjs|js)$/.test(file);
const sourceOf = (files) => {
  const text = readAll([...files].filter(([file]) => isCode(file)).map(([, { blob }]) => blob));
  return { has: (file) => files.has(file), files: [...files.keys()], read: (file) => text.get(files.get(file).blob).toString() };
};
const devWeb = closure(sourceOf(D), ["apps/web/src/", "apps/web/next.config.ts"]);

const matches = (file, patterns) => patterns.some((p) => (p.endsWith("/") ? file.startsWith(p) : file === p));
const same = (a, b) => a?.blob === b?.blob && a?.mode === b?.mode;
const store = (text) => execFileSync("git", ["hash-object", "-w", "--stdin"], { input: text, encoding: "utf8" }).trim();

const problems = [];
const review = [];
/** A stored hand-made file, carried onto a side that moved since it was written. */
function handMade(file) {
  const { main: oldMain, dev: oldDev } = rules.hand[file];
  let text = fs.readFileSync(path.join(here, "hand", file));
  for (const [side, old, now] of [["main", oldMain, M.get(file)?.blob ?? null], ["dev", oldDev, D.get(file)?.blob ?? null]]) {
    if (old === now) continue;
    if (old === null || now === null) { problems.push(`${file}: ${side} added or removed it since its hand-made version`); continue; }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-v2-"));
    const at = (name, value) => { const p = path.join(dir, name); fs.writeFileSync(p, value); return p; };
    const blobs = readAll([old, now]);
    const merged = spawnSync("git", ["merge-file", "-p", at("hand", text), at("old", blobs.get(old)), at("new", blobs.get(now))], { maxBuffer: 1 << 28 });
    fs.rmSync(dir, { recursive: true });
    if (merged.status !== 0) { problems.push(`${file}: ${side} moved and does not apply onto the hand-made version`); continue; }
    review.push(`${file}: ${side} moved; applied onto the hand-made version`);
    text = merged.stdout;
  }
  return { mode: (D.get(file) ?? M.get(file)).mode, blob: store(text) };
}

/** Joins both sides' changes; where they touch the same words the favoured side's stay. A file one side deleted stays only if the favoured side has it. */
function joined(file, favour) {
  const b = B.get(file), m = M.get(file), d = D.get(file);
  if (same(m, d) || same(b, d)) return m;
  if (same(b, m)) return d;
  if (!m || !d) return favour === "main" ? m : d;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-v2-"));
  const blobs = readAll([m.blob, d.blob, ...(b ? [b.blob] : [])]);
  const at = (name, value) => { const p = path.join(dir, name); fs.writeFileSync(p, value); return p; };
  const merged = spawnSync("git", ["merge-file", "-p", favour === "main" ? "--ours" : "--theirs", at("main", blobs.get(m.blob)), at("base", b ? blobs.get(b.blob) : ""), at("dev", blobs.get(d.blob))], { maxBuffer: 1 << 28 });
  fs.rmSync(dir, { recursive: true });
  return { mode: m.mode, blob: store(merged.stdout) };
}
const joinFavour = (file) => rules.join[Object.keys(rules.join).find((p) => matches(file, [p]))];

/** [source, reason]: source is main, dev, hand or none. */
function choose(file) {
  const b = B.get(file), m = M.get(file), d = D.get(file);
  if (rules.hand[file]) return ["hand", "hand-made"];
  if (rules.split[file]) return ["dev", "website's copy of a split file"];
  if (matches(file, rules.drop)) return ["none", "dropped"];
  if (matches(file, rules.main)) return ["main", "listed: main"];
  if (matches(file, rules.dev)) return ["dev", "listed: dev"];
  if (same(m, d)) return ["main", "same"];
  if (joinFavour(file)) return ["join", `both, ${joinFavour(file)}'s words win`];
  if (file.startsWith("apps/web/")) {
    // What main deleted stays deleted, unless dev's website still loads it.
    if (!m && b && isCode(file) && file.startsWith("apps/web/src/") && !isTest(file) && !devWeb.has(file)) return ["none", "main deleted it"];
    return ["dev", "website"];
  }
  if (file.startsWith("packages/")) {
    if (isTest(file)) {
      const subject = subjectOf(file, (f) => M.has(f) || D.has(f));
      if (rules.split[subject]) return ["dev", "website's copy of a split file"];
      if (!subject) return [file.startsWith("packages/server/") || m && !same(b, m) ? "main" : "dev", "test of a shared file"];
      if (rules.hand[subject]) return [m ? "main" : "dev", "test of a shared file"];
      return [choose(subject)[0], "follows its subject"];
    }
    if (!devWeb.has(file)) return ["main", "the website does not load it"];
    if (!m) return ["dev", b ? "main deleted it, the website loads it" : "the website adds it"];
    if (same(b, d)) return ["main", "dev never changed it"];
    if (same(b, m)) return ["dev", "main never changed it"];
    problems.push(`${file}: both sides changed it and the website loads it; it needs a hand-made version`);
    return ["main", "undecided"];
  }
  return ["main", "servers and tools"];
}

const result = new Map();
const plan = [];
const added = (file, reason, entry) => { result.set(file, entry); plan.push(["added", reason, file].join("\t")); };
for (const file of [...new Set([...M.keys(), ...D.keys()])].sort()) {
  const [source, reason] = choose(file);
  const entry = source === "hand" ? handMade(file) : source === "join" ? joined(file, joinFavour(file)) : source === "main" ? M.get(file) : source === "dev" ? D.get(file) : undefined;
  if (entry) result.set(file, entry);
  if (!same(M.get(file), D.get(file)) || source === "hand") plan.push([source, reason, file].join("\t"));
}

// Dev's tests of a shared file run beside main's, so the joined file answers to both.
for (const [file, entry] of D) {
  if (!file.startsWith("packages/") || !isTest(file) || !M.has(file) || same(entry, M.get(file)) || matches(file, [...rules.drop, ...rules.main, ...rules.dev])) continue;
  if (rules.hand[subjectOf(file, (f) => M.has(f) || D.has(f))]) added(file.replace(/\.test\.(tsx?)$/, ".website.test.$1"), "dev's tests of a shared file", entry);
}
// A split file: the website reads dev's version at the old path, the servers main's at a path of its own.
const NOTE = "// The live servers' version of this contract. Tabs opened before the new website still read it, so it stays as it was.\n";
const moved = new Map();
for (const [file, copy] of Object.entries(rules.split)) {
  moved.set(file, copy);
  added(copy, "servers' copy of a split file", { mode: M.get(file).mode, blob: store(NOTE + readAll([M.get(file).blob]).get(M.get(file).blob)) });
  const test = file.replace(/\.ts$/, ".test.ts");
  if (M.has(test)) added(copy.replace(/\.ts$/, ".test.ts"), "servers' copy of a split file", M.get(test));
}
const beforeSplit = sourceOf(result);
for (const [file, entry] of result) {
  const website = file.startsWith("apps/web/") || devWeb.has(file) || same(entry, D.get(file)) && !same(entry, M.get(file));
  if (!isCode(file) || website) continue;
  const text = beforeSplit.read(file), now = redirectImports(beforeSplit, file, text, moved);
  if (now !== text) { result.set(file, { mode: entry.mode, blob: store(now) }); plan.push(["main", "reads the servers' copy of a split file", file].join("\t")); }
}
if (option("--plan")) fs.writeFileSync(option("--plan"), plan.join("\n") + "\n");

// Every local import and imported name in the result must exist, for the website and for the servers.
const merged = sourceOf(result);
const { checkImports } = await import("./graph.mjs");
problems.splice(0, problems.length, ...new Set([...problems, ...checkImports(merged, sourceOf(M), sourceOf(D))]));

const count = {};
for (const line of plan) { const key = line.split("\t").slice(0, 2).join(": "); count[key] = (count[key] ?? 0) + 1; }
console.log(`main ${main.slice(0, 9)}  dev ${dev.slice(0, 9)}  common point ${base.slice(0, 9)}`);
for (const [key, n] of Object.entries(count).sort()) console.log(String(n).padStart(6), key);
if (review.length) console.log(`\nLook at these (${review.length}):\n  ${review.join("\n  ")}`);
if (problems.length) console.log(`\nNot settled (${problems.length}):\n  ${problems.join("\n  ")}`);

if (args.includes("--commit")) {
  if (problems.length) { console.error("\nNothing was committed: settle the list above first."); process.exit(1); }
  if (git("status", "--porcelain")) { console.error("\nNothing was committed: the folder has unsaved changes."); process.exit(1); }
  const index = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "release-v2-")), "index");
  const own = git("ls-tree", "-r", "HEAD", OWN);
  const input = [...result].map(([file, { mode, blob }]) => `${mode} ${blob}\t${file}`).join("\n") + (own ? `\n${own.replace(/ blob /g, " ")}` : "") + "\n";
  const env = { ...process.env, GIT_INDEX_FILE: index };
  execFileSync("git", ["update-index", "--index-info"], { input, env });
  const written = execFileSync("git", ["write-tree"], { env, encoding: "utf8" }).trim();
  fs.rmSync(path.dirname(index), { recursive: true });
  if (written === git("rev-parse", "HEAD^{tree}")) { console.log("\nThe branch already holds this result."); process.exit(0); }
  const parents = [git("rev-parse", "HEAD")];
  for (const side of [main, dev]) if (spawnSync("git", ["merge-base", "--is-ancestor", side, "HEAD"]).status !== 0) parents.push(side);
  const message = `Bring the new website (dev ${dev.slice(0, 9)}) onto main ${main.slice(0, 9)}\n\nMade by scripts/release-v2/merge.mjs; the rules are in scripts/release-v2/RULES.md.\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>\n`;
  const commit = execFileSync("git", ["commit-tree", written, ...parents.flatMap((p) => ["-p", p])], { input: message, encoding: "utf8" }).trim();
  git("merge", "--ff-only", "--quiet", commit);
  console.log(`\nCommitted ${commit.slice(0, 9)}.`);
}
process.exitCode = problems.length ? 1 : 0;
