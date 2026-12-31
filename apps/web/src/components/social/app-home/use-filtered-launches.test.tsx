import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { Board } = await import("../../../../e2e/stub/home-read.ts");
const { useFilteredLaunches } = await import("./use-filtered-launches.ts");
const { laneFiltersOn } = await import("./tab-filters.ts");
const { filterName } = await import("#web/components/blast-ui/blocks/home/filter-name.ts");

type Rows = Readonly<Record<string, string>>;
const NONE: Rows = {};

/** The three columns behind a server from before blast-fun #1934, which refuses a whole read over one filter it does not know. */
async function open(t: TestContext, { fresh = NONE, graduating = NONE, graduated = NONE }: Readonly<{ fresh?: Rows; graduating?: Rows; graduated?: Rows }>, knowsAll = false) {
  const server = new Board().read("24h");
  const all = server.columns as Required<typeof server.columns>;
  const asked: URLSearchParams[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const params = new URL(input, "https://blast.fun").searchParams;
    asked.push(params);
    const unknown = [...params].some(([name, value]) => name.endsWith("_liquidity") || (name.endsWith("age_minutes") && (name !== "new_age_minutes" || Number(value) > 10_080)));
    if (unknown && !knowsAll) return Response.json({ error: { code: "invalid_parameter", message: "" } }, { status: 400 });
    const first = (name: keyof typeof all) => [...params.keys()].some((key) => key.startsWith(`${name}_`)) ? all[name].slice(0, 1) : all[name];
    return Response.json({ ...server, columns: { new: first("new"), graduating: first("graduating"), graduated: first("graduated") } });
  });
  const client = createTestQueryClient();
  const choice = (rows: Rows) => ({ rows, known: false });
  const choices = { new: choice(fresh), graduating: choice(graduating), graduated: choice(graduated) };
  const board = { board: all, live: { ready: false }, read: { isError: false, fetchStatus: "idle", refetch: async () => {} }, stats: new Map() } as unknown as Parameters<typeof useFilteredLaunches>[0];
  let now!: ReturnType<typeof useFilteredLaunches>;
  function Columns() {
    now = useFilteredLaunches(board, choices, "me", server.clock_ms);
    return null;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  await act(async () => root.render(<QueryProvider client={client}><Columns /></QueryProvider>));
  await waitFor(() => (["new", "graduating", "graduated"] as const).every((column) => now.status(column).failed || now.status(column).current), "the filters settle");
  return {
    asked: asked.map((params) => [...params.keys()].filter((key) => /^(new|graduating|graduated)_/.test(key)).join()),
    of: (column: "new" | "graduating" | "graduated") => {
      const { active, failed, partly, stale } = now.status(column);
      return { rows: now.lanes[column]?.length, active, failed, partly, stale };
    },
    /** The column's chips over its rows, as the phone and the desktop write them. */
    chips: (column: "new" | "graduating" | "graduated") => laneFiltersOn(column, choices[column], () => {}, now.status(column).notApplied)
      .map((one) => filterName(one.label, one.notApplied)),
    all: { new: all.new.length, graduating: all.graduating.length, graduated: all.graduated.length },
  };
}

test("a filter the server does not know fails alone: the other columns' filters stay on, and so do that column's own", async (t) => {
  const { asked, of, all, chips } = await open(t, { fresh: { mcMin: "1" }, graduating: { liq: "1000" }, graduated: { liq: "1000", mcMin: "1" } });
  assert.deepEqual(asked, ["new_min_cap,graduating_min_liquidity,graduated_min_cap,graduated_min_liquidity", "new_min_cap,graduated_min_cap"]);
  assert.deepEqual(of("new"), { rows: 1, active: true, failed: false, partly: false, stale: false });
  assert.deepEqual(of("graduating"), { rows: all.graduating, active: true, failed: true, partly: false, stale: false }, "it says that it shows them all");
  assert.deepEqual(of("graduated"), { rows: 1, active: true, failed: true, partly: true, stale: false });
  assert.deepEqual(chips("new"), ["MCap $1+"]);
  assert.deepEqual(chips("graduating"), ["Liq $1K+, not applied"]);
  assert.deepEqual(chips("graduated"), ["MCap $1+", "Liq $1K+, not applied"], "each filter says for itself whether the rows go by it");
});

test("a refusal of the only filters is final until Retry, and a server that knows them all is asked once", async (t) => {
  const refused = await open(t, { graduating: { win: "60" } });
  assert.deepEqual(refused.asked, ["graduating_age_minutes"]);
  assert.deepEqual(refused.of("graduating"), { rows: refused.all.graduating, active: true, failed: true, partly: false, stale: false });
  assert.deepEqual(refused.chips("graduating"), ["Under 1h old, not applied"]);
  const known = await open(t, { graduating: { win: "60" }, fresh: { win: "20000" } }, true);
  assert.deepEqual(known.asked, ["new_age_minutes,graduating_age_minutes"]);
  assert.deepEqual([...known.chips("new"), ...known.chips("graduating")], ["Under 20000m old", "Under 1h old"]);
  assert.deepEqual(known.of("graduating"), { rows: 1, active: true, failed: false, partly: false, stale: false });
});
