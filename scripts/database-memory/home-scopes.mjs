// Planning memory of Home's coin facts for each list. Run from packages/server.
if (!/127\.0\.0\.1:\d+\/blast$/.test(process.env.PLAN_URL)) throw new Error("local throwaway database only");
const R = process.argv[2], url = process.env.PLAN_URL;
const pg = (await import(`${R}/node_modules/pg/lib/index.js`)).default;
const { readCoinFacts } = await import(`${R}/packages/server/src/modules/social/home/coins.ts`);
const c = new pg.Client({ connectionString: url }); await c.connect();
const now = Date.now(), day = now - 864e5, span = { fromMs: day, toMs: now }, o = { includeLiveInputs: true, includeRollingChange: true };
const curves = { fromMs: day, toMs: now, marketCheckpoint: 1e9, kinds: ["trade_buy", "trade_sell"] };
const S = { trending: { curves, presales: { clockMs: now, fromMs: day } }, almost: { almost: curves }, progress: { progress: { minBps: 5000, limit: 30 } }, launched: { launched: { fromMs: day, recentCurves: true } }, plain: {} };
const ex = async (t, v) => { const p = (await c.query(`EXPLAIN (MEMORY, SUMMARY, FORMAT JSON) ${t}`, v)).rows[0]["QUERY PLAN"][0].Planning; return `${Math.round(p["Memory Used"] / 1024)}/${Math.round(p["Memory Allocated"] / 1024)}MB`; };
for (const [n, s] of Object.entries(S)) { let q; await readCoinFacts({ read: async (text, values) => (q = { text, values }, { rows: [] }) }, { kind: "discover", ...s }, span, o); await ex(q.text, q.values); console.log(n, await ex(q.text, q.values), "mentions", q.text.match(/chain_read_v1\.prices\b/g).length); }
await c.end();
