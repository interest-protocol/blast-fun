import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { NO_COST_BASIS } = await import("@blast/core/modules/social/contracts/portfolio.ts");
const { PnlCardDialog } = await import("#web/components/blast-ui/blocks/profile/pnl-card-dialog.ts");
const { replayScope } = await import("#web/components/blast-ui/blocks/profile/card-replay.ts");
const { pnlCardDescription, pnlCardSvg } = await import("#web/components/blast-ui/blocks/profile/pnl-card.ts");
const { ProfilePositions } = await import("#web/app/(app)/(social)/crew/_profile/ProfilePositions.tsx");
const { position } = await import("./use-marked-holdings.ts");

/** The profile's Positions list: what is held, and what was sold out of, in one frame. */

type Read = Parameters<typeof ProfilePositions>[0]["read"];
const KSTL = PROFILE_PNL.assets[0]!;
const LUMN = PROFILE_PNL.assets[1]!;

function coin(symbol: string, value_usd: string | null, over: Partial<PortfolioCoin> = {}): PortfolioCoin {
  return { coin_type: `0x${symbol}::c::C`, symbol, balance: "1000000000", decimals: symbol === "SPEC" || symbol === "DUST" ? 10 : 9, value_usd, ...NO_COST_BASIS, ...over } as PortfolioCoin;
}

const held = (coins: PortfolioCoin[], assets: SocialPnl["assets"] = [], hidden = false): Read => ({
  pnl: { status: "ready", value: { ...PROFILE_PNL, assets } },
  holdings: { status: "ready", rows: coins.map(one => position(one, hidden)), sources: coins },
});

async function mount(node: ReactNode, t: TestContext) {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(node));
  return container;
}

const rows = (container: HTMLElement) => [...container.querySelectorAll('[data-slot="data-row"]')];
const row = (container: HTMLElement, symbol: string) => rows(container).find(one => one.textContent!.includes(symbol));
const button = (container: HTMLElement, label: RegExp) =>
  [...container.querySelectorAll("button")].find((element) => label.test(element.textContent ?? ""));
const frame = (container: HTMLElement) => container.querySelector('[data-slot="data-list"]')!;

test("a long list pages twenty at a time, and the dust folds behind one button until it is asked for", async (t) => {
  const many = Array.from({ length: 23 }, (_, index) => coin(`BIG${index}`, `${100 + index}.00`));
  const container = await mount(<ProfilePositions callsign="kai" hidden={false} read={held([...many, coin("DUST", "0.40"), coin("SPEC", "0.02")])} />, t);
  assert.equal(rows(container).length, 20, "the first page");
  assert.match(container.textContent!, /Show 2 small/);
  await act(async () => button(container, /Show more/)!.click());
  assert.equal(rows(container).length, 23, "the rest of the real positions, the dust still folded");
  await act(async () => button(container, /Show 2 small/)!.click());
  assert.equal(rows(container).length, 25);
  // The fold is one choice for this device, so put it back for the tests after this one.
  await act(async () => button(container, /Hide 2 small/)!.click());
});

test("an unpriced coin is a position, never dust: it is shown, not folded away", async (t) => {
  const container = await mount(<ProfilePositions callsign="kai" hidden={false} read={held([coin("LUMN", null)])} />, t);
  assert.equal(rows(container).length, 1);
  assert.match(rows(container)[0]!.textContent!, /LUMN.*1/);
  assert.doesNotMatch(container.textContent!, /small|\$/);
});

test("nothing held, still syncing, failed and hidden each say so, and none shows another's words", async (t) => {
  const show = async (read: Read, own = false, hidden = false) =>
    (await mount(<ProfilePositions callsign="kai" hidden={hidden} read={read} trade={own ? { shown: true } : undefined} />, t)).textContent!;
  const none: Read = { pnl: { status: "none" }, holdings: { status: "none" } };
  assert.match(await show(held([])), /No open positions/);
  assert.match(await show(none, true), /Connect a wallet to see positions\./);
  assert.match(await show(none), /No open positions/, "a visitor is never told to connect the owner's wallet");
  assert.match(await show({ ...none, holdings: { status: "syncing" } }), /Syncing positions…/);
  let retried = 0;
  const failed = await mount(<ProfilePositions callsign="kai" hidden={false} read={{ ...none, holdings: { status: "error", retry: () => { retried += 1; } } }} />, t);
  assert.match(failed.textContent!, /Positions could not load\./);
  assert.doesNotMatch(failed.textContent!, /No open positions/);
  await act(async () => button(failed, /Try again/)!.click());
  assert.equal(retried, 1);
  assert.doesNotMatch(await show(held([coin("KSTL", "25.00")], [KSTL], true), false, true), /25|80|\$/);
});

test("Open and Closed stand in one frame with the same columns; a coin sold out of keeps its result and its card", async (t) => {
  const open = coin("KSTL", "200.00", { coin_type: KSTL.coin_type, balance: KSTL.tracked_balance, decimals: 6 });
  const container = await mount(<ProfilePositions callsign="kai" hidden={false} read={held([open], PROFILE_PNL.assets)} />, t);
  const list = frame(container);
  assert.ok(row(container, "KSTL")!.querySelector('[aria-label="PnL card for KSTL"]'));
  const acts = list.getAttribute("data-action");
  await act(async () => button(container, /^Closed$/)!.click());
  assert.equal(frame(container), list, "the switch keeps the frame");
  assert.equal(list.getAttribute("data-action"), acts, "and its action column, so no figure moves");
  assert.equal(row(container, "KSTL"), undefined, "a coin still held is not closed");
  assert.match(row(container, "LUMN")!.textContent!, /−\$250/);
  assert.ok(row(container, "LUMN")!.querySelector('[aria-label="PnL card for LUMN"]'));
});

test("Closed waits for the record, and a record that failed or is incomplete never reads as no closed positions", async (t) => {
  const closed = async (pnl: Read["pnl"]) => {
    const container = await mount(<ProfilePositions callsign="kai" hidden={false} read={{ ...held([coin("KSTL", "5.00")]), pnl, retry: () => {} }} />, t);
    await act(async () => button(container, /^Closed$/)!.click());
    return container.innerHTML;
  };
  assert.match(await closed({ status: "loading" }), /aria-label="Loading positions"/);
  assert.match(await closed({ status: "error" }), /Positions could not load\..*Try again/s);
  assert.match(await closed({ status: "ready", value: { ...PROFILE_PNL, assets: [], wallet_sync: { ...PROFILE_PNL.wallet_sync, status: "syncing" } } as never }), /Syncing positions/);
  assert.match(await closed({ status: "ready", value: { ...PROFILE_PNL, assets: [], history_complete: false } }), /No closed positions found yet/);
  assert.match(await closed({ status: "ready", value: { ...PROFILE_PNL, assets: [], history_complete: true } }), /No closed positions</);
});

test("a card made from one wallet's positions says so in its picture and its words; the account's does not", async (t) => {
  const card = async (wallet: boolean) => {
    const made: Parameters<typeof replayScope>[0][] = [];
    const container = await mount(<PnlCardDialog value={({ card }) => { made.push(card); return null; }}>
      <ProfilePositions callsign="kai" wallet={wallet} hidden={false} read={held([coin("KSTL", "200.00", { coin_type: KSTL.coin_type })], [KSTL])} />
    </PnlCardDialog>, t);
    await act(async () => container.querySelector<HTMLElement>('[aria-label="PnL card for KSTL"]')!.click());
    return made[0]!;
  };
  const [one, account] = [await card(true), await card(false)];
  for (const read of [pnlCardDescription, pnlCardSvg]) {
    assert.match(read(one), /Wallet · Since launch/);
    assert.doesNotMatch(read(account), /Wallet/);
  }
  assert.equal(replayScope(one), null, "the replay counts every wallet, so one wallet's coin has none");
  assert.deepEqual(replayScope(account), { coin: KSTL.coin_type });
});

test("a card needs an account to sign it and every figure of its own coin; another coin's gap does not hide it", async (t) => {
  const gap = { ...LUMN, tracked_balance: "5", basis_usd: null, realized_usd: null, unrealized_usd: null, total_usd: null };
  const coins = [coin("KSTL", "200.00", { coin_type: KSTL.coin_type }), coin("LUMN", "5.00", { coin_type: LUMN.coin_type })];
  const known = await mount(<ProfilePositions callsign="kai" hidden={false} read={held(coins, [KSTL, gap])} />, t);
  assert.ok(row(known, "KSTL")!.querySelector('[aria-label^="PnL card"]'));
  assert.equal(row(known, "LUMN")!.querySelector('[aria-label^="PnL card"]'), null);
  const wallet = await mount(<ProfilePositions hidden={false} read={held(coins, [KSTL, gap])} />, t);
  assert.equal(wallet.querySelector('[aria-label^="PnL card"]'), null);
  assert.equal(frame(wallet).getAttribute("data-action"), null, "no row has an action, so no column waits for one");
});

test("your row's Sell names its coin to a screen reader, whether it opens the ticket or its menu", async (t) => {
  const kstl = coin("KSTL", "200.00");
  for (const swapCoin of [undefined, { coinType: kstl.coin_type }]) {
    const portfolio = { coins: [kstl], quickSell: () => ({ onSell: () => {}, swapCoin }) } as never;
    const container = await mount(<ProfilePositions callsign="kai" hidden={false} read={held([kstl])} trade={{ portfolio, shown: true }} />, t);
    assert.equal(button(container, /^Sell$/)?.getAttribute("aria-label"), "Sell KSTL");
  }
});
