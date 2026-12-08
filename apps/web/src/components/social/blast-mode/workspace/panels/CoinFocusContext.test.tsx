import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";

import type { HomeHolderPosition, HomeHoldersPage } from "@blast/core/modules/social/contracts/coin-market.ts";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import { handClock } from "../../../../../../test/fixtures/workspace/live-clock.ts";
import { people, proofThread } from "../../../../../../test/fixtures/workspace/redesign-fixtures.ts";
installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { WorkspaceLiveProvider } = await import("../live-clock");
const require = createRequire(import.meta.url);
const { transformSync } = require("next/dist/compiled/babel/core");
const reactCompiler = require("babel-plugin-react-compiler");
const compiledModules = new Set([
  "./CoinFocusContext.tsx",
  "./CoinPanel.tsx",
  "../../../ViewerState.tsx",
].map((path) => new URL(path, import.meta.url).href));
// The default test loader only transpiles JSX. Apply the production compiler to the filter views.
const compiler = registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!compiledModules.has(url)) return loaded;
    const { code } = transformSync(String(loaded.source), {
      babelrc: false, configFile: false, filename: new URL(url).pathname.replace(/\.tsx$/, ".js"), plugins: [reactCompiler],
    });
    assert.match(code, /react\/compiler-runtime/);
    return { ...loaded, source: code };
  },
});
const [{ HolderPositions }, { CoinPanel }] = await Promise.all([
  import("./CoinFocusContext"),
  import("./CoinPanel"),
]).finally(() => compiler.deregister());
const { holderRows } = await import("./holder-rows");
const { FollowingOnlyContext } = await import("./panel-context");
const { createWorkspaceStore } = await import("../model");
const { ViewerStateProvider } = await import("#web/components/social/ViewerState.tsx");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");

const COIN = "0x2::wal::WAL";
const account = (callsign: string, why?: string | null): HomeHolderPosition => ({
  actor: { type: "account", callsign, display_name: callsign, avatar_url: null, x_handle: null, verified: false, path: `/@${callsign}` },
  balance: "30000000000000", share_bps: 100, value_usd: "12380.00", average_entry_usd: "0.3086",
  basis_usd: "9260.00", basis_complete: true, pnl_usd: "3120.00", pnl_multiple: "1.3400", why,
});
const wallet: HomeHolderPosition = {
  actor: { type: "address", address: `0x${"ab".repeat(32)}`, short: "0xabab…abab" },
  balance: "1000000000", share_bps: 1, value_usd: null, average_entry_usd: null, basis_usd: null, basis_complete: true, pnl_usd: null, pnl_multiple: null, why: null,
};
const kenji = account("kenji", "Storage demand from AI agents is only starting");
const ana = account("ana", null);
const theo = account("theo", "Mainnet usage keeps climbing");

test("the holders' filters: With thesis keeps the holders with a why, Following only the accounts followed, each empty state names what emptied it", () => {
  const follows = (callsign: string) => callsign === "kenji" || callsign === "ana";
  const shown = (holders: readonly HomeHolderPosition[], filters: Parameters<typeof holderRows>[1]) => {
    const { rows, empty } = holderRows(holders, filters);
    return empty ?? rows.map((row) => row.actor.type === "account" ? row.actor.callsign : "wallet");
  };
  const page = [kenji, ana, wallet, theo, account("luca")];
  assert.deepEqual(shown(page, { follows: null, withThesis: false }), ["kenji", "ana", "wallet", "theo", "luca"]);
  assert.deepEqual(shown(page, { follows: null, withThesis: true }), ["kenji", "theo"]);
  assert.deepEqual(shown(page, { follows, withThesis: false }), ["kenji", "ana"]);
  assert.deepEqual(shown(page, { follows, withThesis: true }), ["kenji"]);
  assert.equal(shown([], { follows: null, withThesis: true }), "No indexed holders");
  assert.equal(shown([wallet, ana], { follows: null, withThesis: true }), "No holders with a thesis");
  assert.equal(shown([theo], { follows, withThesis: true }), "No one you follow holds this coin");
  assert.equal(shown([ana, theo], { follows, withThesis: true }), "None of the holders you follow has a thesis");
});

/** The table for one read of `holders` (`withThesis` set or not). */
async function mount(t: TestContext, holders: readonly HomeHolderPosition[], withThesis: boolean, session?: Readonly<{ following: () => Promise<Response>; view?: ReactNode }>) {
  const page: HomeHoldersPage = { coin_type: COIN, presale_id: null, decimals: 9, price_usd: "0.41", price_as_of_ms: 1, holders, as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) =>
    String(input) === "/api/social/viewer-state" && session ? session.following() : Response.json(page);
  const time = handClock();
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    globalThis.fetch = originalFetch;
  });
  const asset = { network: "mainnet", coin_type: COIN } as Parameters<typeof HolderPositions>[0]["asset"];
  await act(async () => {
    const positions = <HolderPositions asset={asset} coin={null} visible withThesis={withThesis} />;
    root.render(<WorkspaceLiveProvider clock={time.clock}>
      {session ? <QueryProvider client={client}>
        <ViewerStateProvider getAccessToken={async () => "fixture-token"}>
          {session.view ?? <FollowingOnlyContext value>{positions}</FollowingOnlyContext>}
        </ViewerStateProvider>
      </QueryProvider> : positions}
    </WorkspaceLiveProvider>);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  const cells = (role: string) => [...container.querySelectorAll("tr")].map((row) => [...row.querySelectorAll(role === "cell" ? "td" : "th")].map((cell) => `${cell.className}:${cell.textContent}`).at(-1));
  return { container, cells };
}

test("the Thesis column: a fifth column after Avg entry, the holder's why, an empty cell without one", async (t) => {
  const { container, cells } = await mount(t, [kenji, ana, wallet], false);
  const head = [...container.querySelectorAll("th")].map((cell) => cell.textContent);
  assert.deepEqual(head, ["Trader", "Position", "PnL", "Avg entry", "Thesis"]);
  assert.equal(container.querySelector("table")?.className, "holderTable table");
  assert.deepEqual(cells("cell").slice(1), ["thesis:Storage demand from AI agents is only starting", "thesis:", "thesis:"]);
});

test("With thesis lists only the holders with a why, and says so when none has one", async (t) => {
  const { cells } = await mount(t, [kenji, ana, wallet, theo], true);
  assert.deepEqual(cells("cell").slice(1), ["thesis:Storage demand from AI agents is only starting", "thesis:Mainnet usage keeps climbing"]);
  const { container } = await mount(t, [ana, wallet], true);
  assert.equal(container.querySelector("table"), null);
  assert.match(container.querySelector('[role="status"]')?.textContent ?? "", /^No holders with a thesis$/);
});

function tradesView() {
  const store = createWorkspaceStore();
  store.add({ panel_id: "test", network: "mainnet", chain: "sui", coin_type: COIN, presale_id: null });
  const panel = store.getSnapshot().panels.test!;
  const thread = { ...proofThread("KSTL"), coin_type: COIN };
  return <CoinPanel focus panel_id={panel.panel_id} asset={panel} effective_visibility
    coin_setup={{ ...panel.coin, tabs: { ...panel.coin.tabs, selected: "activity" } }}
    onSetupChange={() => {}}
    actions={{ trade: null, authenticated: true, actor_key: "fixture", signIn: () => {} }}
    reads={{
      coin: async () => ({ coin_type: COIN, symbol: "WAL", name: "Walrus", decimals: 9, price_usd: null }),
      chart: async () => null, holders: async () => null, activity: async () => thread,
    }}
  />;
}

for (const view of ["Holders", "Trades"]) {
  test(`Following only updates ${view} when relationships arrive after the rows`, { timeout: 5000 }, async (t) => {
    const requested = Promise.withResolvers<void>();
    const relationships = Promise.withResolvers<Response>();
    const { container } = await mount(t, [kenji, ana], false, {
      following: () => {
        requested.resolve();
        return relationships.promise;
      },
      view: view === "Trades" ? tradesView() : undefined,
    });
    const selector = view === "Holders" ? "tbody tr" : 'ol[aria-label="Recent trades, last 24 hours"] li';
    if (view === "Trades") {
      assert.ok(container.querySelector(selector), "Trades load before turning on the filter");
      const checkboxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
      const checkbox = [...checkboxes].find((input) => input.labels?.[0]?.textContent === "Following only");
      assert.ok(checkbox);
      await act(async () => checkbox.click());
    }
    await requested.promise;
    assert.equal(container.querySelector(selector), null);

    await act(async () => {
      relationships.resolve(Response.json({
        reactions: {},
        follows: { accounts: { kenji: true, [people.mara.callsign]: true }, presales: {} },
        follows_you: {},
        backers: {},
      }));
      await new Promise<void>((resolve) => setImmediate(resolve));
    });

    const rows = [...container.querySelectorAll(selector)];
    assert.equal(rows.length, 1);
    assert.match(rows[0]!.textContent ?? "", view === "Holders" ? /kenji/ : /Mara/);
  });
}

