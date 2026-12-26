import assert from "node:assert/strict";
import test from "node:test";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { coinScreenFixture } from "../../../../test/fixtures/social/bonding/coin-screen-fixtures.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";

const { window, document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { BondingCoinScreen } = await import("./BondingCoinScreen.tsx");
const { coinsByIdsQuery } = await import("../coin-home/home-client.ts");

test("the graduation split keeps only the reader's choice through a name, holder and layout refresh", async t => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available");
  const { data } = page.curve;
  const { launch } = data;
  const { coinType, economics } = launch;
  const wallet = "0x" + "4".repeat(64);
  const inputs = { ...economics.inputs, virtualQuote: 1_899_999_000_000_000n };
  const plan = { ...data.plan, recipients: [{ recipient: { destination: wallet, vestingTerms: null }, memeBps: 1000n, quoteBps: 0n }] };
  const curve = { ...page.curve, data: { ...data, launch: { ...launch, economics: { ...economics, inputs } }, plan } };
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  let phone = false;
  const media = window.matchMedia.bind(window);
  t.mock.method(window, "matchMedia", (query: string) => ({ ...media(query), matches: phone && query === SHELL_PHONE_QUERY }));
  const host = document.createElement("div");
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const slots = { activity: null, chart: <span />, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  const render = (key = "same") => act(async () => root.render(withQueryClient(client,
    <BondingCoinScreen key={key} page={{ ...page, curve }} details={null} slots={slots} />,
  )));
  const split = () => host.querySelector<HTMLDetailsElement>('[aria-labelledby="coin-checks"] details')!;
  async function toggle() {
    await act(async () => {
      const current = split();
      const changed = new Promise<void>(resolve => current.addEventListener("toggle", () => resolve(), { once: true }));
      current.querySelector("summary")!.click();
      await changed;
    });
  }

  window.history.replaceState({}, "", "/coin/fixture");
  await render();
  assert.match(host.querySelector('[aria-labelledby="coin-checks"]')!.textContent, /Extreme risk/);
  assert.match(split().textContent, /4444/);
  assert.equal(split().open, false);
  await toggle();
  const desktop = split();
  client.setQueryData([...queryKeys.suiName(wallet), "confirmed"], "nova.sui");
  client.setQueryData(coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey, {
    coins: [{ ...fixtureMarket(), presale_id: null, coin_type: coinType }], missing: [], clock_ms: Date.now(), window: "24h",
    as_of: { checkpoint: 111, timestamp_ms: Date.now(), lag_ms: 0 }, pool_volumes: {},
  });
  await render();
  assert.match(split().textContent, /nova\.sui/);
  assert.equal(split().open, true);
  // A refresh can replace the entry's state at the same time that the card moves.
  window.history.replaceState({ __NA: true }, "");
  phone = true;
  await render();
  assert.notEqual(split(), desktop);
  assert.equal(split().open, true);
  assert.deepEqual(window.history.state, { __NA: true, blastListContent: { ["coin-curve-split:" + coinType]: true } });
  client.setQueryData([...queryKeys.suiName(wallet), "confirmed"], null);
  await render("remount");
  assert.equal(split().open, true);
  assert.doesNotMatch(split().textContent, /nova\.sui/);
  await toggle();
  phone = false;
  await render("remount");
  assert.equal(split().open, false);
  await toggle();
  window.history.pushState({}, "");
  await render("fresh");
  assert.equal(split().open, false, "a new visit to the same coin starts closed");
});
