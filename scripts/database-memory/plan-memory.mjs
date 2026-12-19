// Run with the repo's runtime-type hooks. argv[2] = repo root.
import { writeFileSync } from "node:fs";
const R = process.argv[2], url = process.env.PLAN_URL;
if (!/127\.0\.0\.1:\d+\/blast$/.test(url)) throw new Error("local throwaway database only");
const pg = (await import(`${R}/node_modules/pg/lib/index.js`)).default;
const { migrateDatabase } = await import(`${R}/packages/core/src/modules/database/migrations.ts`);
const { createPool } = await import(`${R}/packages/core/src/modules/database/pool.ts`);
const pool = createPool(url, { max: 2 });
try { console.log("app migrations", (await migrateDatabase(pool)).length); } catch (e) { console.log("migrate", e.message); process.exit(1); }
const { readCoinFacts } = await import(`${R}/packages/server/src/modules/social/home/coins.ts`);
const { MARKET_COIN_SQL } = await import(`${R}/packages/server/src/modules/social/home/market.ts`);
const now = Date.now(), got = {};
const cap = (name) => ({ read: async (text, values) => { got[name] ??= { text, values }; return { rows: [] }; } });
const span = { fromMs: now - 3600000, toMs: now };
await readCoinFacts(cap("facts discover"), { kind: "discover" }, span, {});
await readCoinFacts(cap("facts discover live+rolling"), { kind: "discover" }, span, { includeLiveInputs: true, includeRollingChange: true });
await readCoinFacts(cap("facts discover presales+curves"), { kind: "discover", presales: { clockMs: now, fromMs: span.fromMs }, curves: { fromMs: span.fromMs, toMs: now, marketCheckpoint: 1e9, kinds: ["trade_buy","trade_sell"] } }, span, { includeLiveInputs: true, includeRollingChange: true });
got["market coin"] = { text: MARKET_COIN_SQL, values: ["0x2::sui::SUI", now] };
writeFileSync(process.env.OUT, JSON.stringify(got));
const c = new pg.Client({ connectionString: url }); await c.connect();
for (const [n, q] of Object.entries(got)) {
  for (const [label, set] of [["default", []], ["collapse 1", ["join_collapse_limit=1","from_collapse_limit=1"]]]) {
    for (const s of ["join_collapse_limit=8","from_collapse_limit=8", ...set]) await c.query(`SET ${s}`);
    const out = [];
    for (let i = 0; i < 2; i++) { const r = (await c.query(`EXPLAIN (MEMORY, SUMMARY, FORMAT JSON) ${q.text}`, q.values)).rows[0]["QUERY PLAN"][0]; out.push(`${r["Planning Time"].toFixed(0)}ms ${((r.Planning?.["Memory Used"] ?? r["Planning"]?.["Memory Used"])/1024).toFixed(0)}/${(r.Planning?.["Memory Allocated"]/1024).toFixed(0)}MB cost ${Math.round(r.Plan["Total Cost"])}`); }
    console.log(n, "|", label, "|", out.join(" ; "), "| sql", q.text.length);
  }
}
await c.end(); await pool.end();
