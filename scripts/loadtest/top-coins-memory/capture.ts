// Builds the app Home for the four windows as the lanes publisher does, over a seeded database, and writes every statement it
// sent, with its own values, as psql scripts: one file per connection, in the order that connection sent them.
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, writeFile } from "node:fs/promises";
import pg from "pg";
import { createRequire } from "node:module";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { HOME_WINDOWS } from "@blast/core/modules/social/contracts/home.ts";
import { createReadCache } from "./src/modules/social/read-cache.ts";
import { createSocialHomeRoutes } from "./src/modules/social/home/route.ts";
import { noteLeaderboard, resetProTraders } from "./src/modules/social/home/pro-traders.ts";
import { TOP_COIN_COUNTS_SERVICES_SQL, TOP_COIN_COUNTS_SQL, TOP_COINS_MARKET_SQL } from "./src/modules/social/happening/top-coins.ts";

const { prepareValue } = createRequire(import.meta.url)("pg/lib/utils");
const NOW = 1_797_600_000_000;
const CP = 100_000_000;
const [size, reads, out] = [process.env.SIZE!, Number(process.env.READS), process.env.OUT!];
const url = (role: string) => `${process.env.BASE}/capture-${size}?options=${encodeURIComponent(`-c role=${role}`)}`;
const tag = new AsyncLocalStorage<string>();
type Sent = { n: number; window: string; slot: string; sql: string; values: readonly unknown[]; ms: number; rows: number; error?: string };
const sent: Sent[] = [];
function capturing(role: string, name: string): ReadableDatabase & { end(): Promise<void> } {
  const pool = new pg.Pool({ connectionString: url(role), max: 20 });
  const busy = new Set<number>();
  return {
    async read(sql: string, values: readonly unknown[] = [], rowMode?: "array") {
      let slot = 0; while (busy.has(slot)) slot++;
      busy.add(slot);
      const entry: Sent = { n: sent.length, window: tag.getStore() ?? "-", slot: `${name}${slot}`, sql, values, ms: performance.now(), rows: 0 };
      sent.push(entry);
      try {
        const result = await pool.query({ text: sql, values: [...values], ...(rowMode && { rowMode }) } as never) as never as { rows: unknown[] };
        entry.rows = result.rows.length;
        return result as never;
      } catch (error) { entry.error = String(error); throw error; } finally { entry.ms = performance.now() - entry.ms; busy.delete(slot); }
    },
    end: () => pool.end(),
  };
}
const replica = capturing("blast_replica", "replica");
const primary = capturing("blast_web", "primary");
resetProTraders();
const accounts = await primary.read<{ id: string }>("SELECT account_id::text AS id FROM social_accounts WHERE privacy = 'public' ORDER BY callsign LIMIT 100");
sent.length = 0;
await noteLeaderboard(accounts.rows.map((r) => r.id), Date.now());
const routes = createSocialHomeRoutes({
  kit: { route: (_: unknown, run: unknown) => run } as never, database: () => replica, ledgerDatabase: () => primary, wallets: {} as never, config: (async () => ({})) as never,
  terms: null, now: () => NOW, buildReads: reads,
  caches: { discoverBase: createReadCache(10_000, 64), appHome: createReadCache(10_000, 16) },
});
const pages = await Promise.all(HOME_WINDOWS.map((window) => tag.run(window, () => routes.readAppHome(window))));
for (const page of pages) console.log(size, reads, page.window, Object.entries(page.columns).map(([k, v]) => `${k} ${v.length}`).join(", "));

const quote = (v: string) => `'${v.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;
/** node-postgres sends a query without values through the simple protocol, and any other through the extended one, values as text. */
const script = (label: string, sql: string, values: readonly unknown[]) => {
  const ready = values.map((v) => prepareValue(v));
  if (ready.some((v) => v === null)) throw new Error("a NULL value: psql cannot bind one");
  return `/*${label}*/ ${sql.trim()}${values.length ? `\n\\bind ${ready.map((v) => quote(String(v))).join(" ")} \\g` : ";"}\n`;
};
const explain = (label: string, sql: string, values: readonly unknown[]) => script(label, `EXPLAIN (ANALYZE, MEMORY, BUFFERS, SETTINGS) ${sql.trim()}`, values);
const id = (s: Sent) => `h${String(s.n).padStart(3, "0")}-${s.window}`;
const dir = `${out}/home-${size}-${reads}`;
await mkdir(dir, { recursive: true });
for (const slot of new Set(sent.map((s) => s.slot))) await writeFile(`${dir}/${slot}.sql`, sent.filter((s) => s.slot === slot).map((s) => script(id(s), s.sql, s.values)).join(""));
await writeFile(`${dir}/explain.sql`, sent.map((s) => `\\echo == ${id(s)} ${s.slot}\nSET ROLE ${s.slot.startsWith("primary") ? "blast_web" : "blast_replica"};\n${explain(id(s), s.sql, s.values)}`).join(""));
const clock = NOW - 60_000;
for (const [name, sql, values] of [
  ["count-plain", TOP_COIN_COUNTS_SQL, [clock, NOW, CP]], ["count-services", TOP_COIN_COUNTS_SERVICES_SQL, [clock, NOW, CP]], ["price", TOP_COINS_MARKET_SQL, [clock, NOW]],
] as const) {
  await writeFile(`${out}/${name}.sql`, script(name, sql, values));
  await writeFile(`${out}/explain-${name}.sql`, explain(name, sql, values));
}
const failed = sent.filter((s) => s.error);
console.log(size, reads, "statements", sent.length, "connections", new Set(sent.map((s) => s.slot)).size, "distinct texts", new Set(sent.map((s) => s.sql)).size, "failed", failed.length, failed.map((s) => `${id(s)} ${s.error}`).slice(0, 5));
console.log(sent.map((s) => `${id(s)} ${s.slot} rows ${s.rows} ${s.ms.toFixed(0)}ms ${s.sql.length}b ${s.sql.trim().replace(/\s+/g, " ").slice(0, 70)}`).join("\n"));
await Promise.all([replica.end(), primary.end()]);
