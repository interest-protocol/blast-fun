// Peak memory and time for N reads at once, per mode. Prints one line per (mode, N).
import { readFileSync } from "node:fs";
if (!/127\.0\.0\.1:\d+\/blast$/.test(process.env.PLAN_URL)) throw new Error("local throwaway database only");
const R = process.argv[2], url = process.env.PLAN_URL, CG = process.env.CG, MS = Number(process.env.MS ?? 12000);
const pg = (await import(`${R}/node_modules/pg/lib/index.js`)).default;
const got = JSON.parse(readFileSync(process.env.OUT)); const Q = [got["facts discover live+rolling"], got["market coin"], got["facts discover"], got["facts discover presales+curves"]];
Q[1].values[0] = "0x" + (1001).toString(16).padStart(64, "0") + "::c::C";
const NOJIT = ["jit=off", "max_parallel_workers_per_gather=0"];
const MODES = {
  "as now": { set: [] },
  "jit+parallel off": { set: NOJIT },
  "jit on every query": { set: ["jit_above_cost=0", "jit_inline_above_cost=0", "jit_optimize_above_cost=0"] },
  "kept plans, auto": { set: NOJIT, name: true },
  "kept plans, generic": { set: [...NOJIT, "plan_cache_mode=force_generic_plan"], name: true },
};
const anon = () => Number(/^anon (\d+)/m.exec(readFileSync(`${CG}/memory.stat`, "utf8"))[1]) / 2 ** 20;
const q = (v, p) => v.sort((a, b) => a - b)[Math.floor(p * (v.length - 1))];
for (const [mode, m] of Object.entries(MODES)) for (const N of [1, 4, 10, 16, 40]) {
  await new Promise((r) => setTimeout(r, 1500)); const base = anon();
  const cs = await Promise.all(Array.from({ length: N }, async () => { const c = new pg.Client({ connectionString: url, statement_timeout: 60000 }); await c.connect(); for (const s of m.set) await c.query(`SET ${s}`); return c; }));
  const run = (c, i) => { const x = Q[i % Q.length]; return c.query(m.name ? { name: "q" + (i % Q.length), text: x.text, values: x.values } : x); };
  let cold = base, warm = base, errs = 0, phase = "cold"; const t = setInterval(() => { const a = anon(); if (phase === "cold") cold = Math.max(cold, a); else warm = Math.max(warm, a); }, 10);
  const t0 = performance.now(); let rows;
  await Promise.all(cs.map(async (c, j) => { for (let i = 0; i < Q.length * (m.name && !m.set.some((s) => /generic/.test(s)) ? 6 : 1); i++) { const r = await run(c, i + j).catch(() => (errs++, null)); rows ??= r?.rows.length; } }));
  const coldMs = performance.now() - t0; phase = "warm"; const lat = [], end = performance.now() + MS;
  await Promise.all(cs.map(async (c, j) => { for (let i = j; performance.now() < end; i++) { const s = performance.now(); await run(c, i).catch(() => errs++); lat.push(performance.now() - s); } }));
  clearInterval(t); const n = lat.length;
  console.log(`${mode.padEnd(20)} N=${String(N).padStart(2)} first-run peak +${(cold - base).toFixed(0)}MB (${coldMs.toFixed(0)}ms) | steady peak +${(warm - base).toFixed(0)}MB  median ${q(lat, .5).toFixed(0)}ms p95 ${q(lat, .95).toFixed(0)}ms  ${(n / MS * 1000).toFixed(1)}/s errors ${errs} rows ${rows}`);
  await Promise.all(cs.map((c) => c.end()));
}
