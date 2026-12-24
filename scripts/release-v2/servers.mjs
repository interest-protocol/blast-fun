// Lists every file the live servers load whose text on this branch is not `main`'s.
//   node scripts/release-v2/servers.mjs [--main <sha>] [--diff]
import path from "node:path";
import { git as ask } from "../eslint/git-env.mjs";
import { closure } from "./graph.mjs";

const args = process.argv.slice(2);
const main = args.includes("--main") ? args[args.indexOf("--main") + 1] : "origin/main";
const git = (...rest) => ask(rest, { cwd: path.join(import.meta.dirname, "../.."), maxBuffer: 1 << 28 });
const files = new Set(git("ls-tree", "-r", "-z", "--name-only", "HEAD").split("\0").filter(Boolean));
const read = new Map();
const source = { has: (f) => files.has(f), files: [...files], read: (f) => read.get(f) ?? read.set(f, git("show", `HEAD:${f}`)).get(f) };
const loaded = closure(source, ["apps/backend-api/src/", "apps/workers/src/", "apps/db-backup/"]);
const changed = git("diff", "--numstat", main, "HEAD").trim().split("\n").map((line) => line.split("\t")).filter(([, , file]) => loaded.has(file));
console.log(`The servers load ${loaded.size} files; ${changed.length} differ from ${main}.`);
for (const [plus, minus, file] of changed) console.log(`+${plus}\t-${minus}\t${file}`);
if (args.includes("--diff")) console.log(git("diff", "-w", main, "HEAD", "--", ...changed.map(([, , file]) => file)));
