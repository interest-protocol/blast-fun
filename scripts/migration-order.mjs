// A database applies its migrations in the order of their numbers and records each one by name. A new
// migration goes after every one that `main` and `dev` hold, and one that both the target and `main` hold stays as it is.
//
//   node scripts/migration-order.mjs --base <the merge's target> --main <ref> --dev <ref>
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { git } from "./eslint/git-env.mjs";

const FOLDER = "packages/core/src/modules/database/migrations/";
/** On `dev` since before this check, and written to run after `main`'s. Never add to it: take the next number. */
const EARLIER_ON_DEV = new Set([
  "0175_mayan_bridge_out", "0186_telegram_live", "0187_telegram_general", "0188_telegram_community",
  "0203_telegram_qsui", "0208_social_explorer_choices", "0221_sponsor_intents_restate",
]);

const nameOf = (file) => file.replace(/\.(up|down)\.sql$/, "");
function numberOf(name) {
  if (!/^\d{4}_/.test(name)) throw new Error(`${name}: a migration starts with its four-digit number`);
  return Number(name.slice(0, 4));
}

/** What is wrong with the migrations of `head`. Each argument maps a file name to its content's id. */
export function migrationFaults({ head, base, main, dev }) {
  const faults = [];
  const names = (files) => new Set(Object.keys(files).map(nameOf));
  const others = new Set([...names(base), ...names(main), ...names(dev)]);
  const last = Math.max(0, ...[...others].filter((name) => !EARLIER_ON_DEV.has(name)).map(numberOf));
  const added = [...names(head)].filter((name) => !others.has(name) && !EARLIER_ON_DEV.has(name));
  for (const name of added) {
    if (numberOf(name) <= last) faults.push(`${name}: another branch already holds ${String(last).padStart(4, "0")}, so give it a number after that`);
    const same = [...others, ...added.slice(0, added.indexOf(name))].find((other) => other.slice(5) === name.slice(5));
    if (same) faults.push(`${name}: ${same} is there already, and a change under two numbers runs twice, so name this one for what it adds`);
    if (added.some((twin) => twin !== name && numberOf(twin) === numberOf(name))) faults.push(`${name}: two new migrations share its number`);
  }
  for (const [file, content] of Object.entries(main)) {
    if (file.endsWith(".up.sql") && head[file] && head[file] !== content) faults.push(`${file}: it is applied as main holds it, so change the database in a new migration`);
    if (base[file] && !head[file]) faults.push(`${file}: main holds it, so it stays: undo what it did in a new migration`);
  }
  return faults;
}

function migrationsAt(ref, cwd) {
  return Object.fromEntries(git(["ls-tree", "-r", "-z", ref, "--", FOLDER], { cwd }).split("\0").filter((line) => line.endsWith(".sql")).map((line) => {
    const [entry, path] = line.split("\t");
    return [basename(path), entry.split(" ")[2]];
  }));
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { base: { type: "string" }, main: { type: "string" }, dev: { type: "string" }, head: { type: "string", default: "HEAD" } } });
  const cwd = process.cwd();
  const at = Object.fromEntries(["head", "base", "main", "dev"].map((name) => [name, migrationsAt(values[name], cwd)]));
  if (!Object.keys(at.main).length || !Object.keys(at.head).length) throw new Error(`No migration found in ${FOLDER}`);
  const faults = migrationFaults(at);
  if (faults.length) {
    console.error(faults.join("\n"));
    process.exit(1);
  }
  console.log(`${Object.keys(at.head).length / 2} migrations are in order.`);
}
