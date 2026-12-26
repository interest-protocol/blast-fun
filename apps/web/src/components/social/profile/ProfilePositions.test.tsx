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
  assert.match(await show(held([])), /No positions/);
  assert.match(await show(none, true), /Connect a wallet to see positions\./);
  assert.match(await show(none), /No positions/, "a visitor is never told to connect the owner's wallet");
  assert.match(await show({ ...none, holdings: { status: "syncing" } }), /Syncing positions…/);
  let retried = 0;
  const failed = await mount(<ProfilePositions callsign="kai" hidden={false} read={{ ...none, holdings: { status: "error", retry: () => { retried += 1; } } }} />, t);
  assert.match(failed.textContent!, /Positions couldn’t load\./);
  assert.doesNotMatch(failed.textContent!, /No positions/);
  await act(async () => button(failed, /Try again/)!.click());
  assert.equal(retried, 1);
  assert.doesNotMatch(await show(held([coin("KSTL", "25.00")], [KSTL], true), false, true), /25|80|\$/);
});

/** What is left of KSTL in the wallet: the same coins the record accounts for. */
const heldKstl = coin("KSTL", "200.00", { coin_type: KSTL.coin_type, balance: KSTL.tracked_balance, decimals: 6, basis_usd: "240.00", basis_complete: true, pnl_usd: "-40.00" });

test("each row has the coin's whole PnL, sold and still held together, and the sold-out coins follow in the same list", async (t) => {
  const container = await mount(<ProfilePositions callsign="kai" hidden={false} read={held([heldKstl], [{ ...KSTL, invested_usd: "400.00" }, { ...LUMN, invested_usd: "500.00" }])} />, t);
  // The part still held lost $40 and the part sold made $120. The row says neither alone.
  assert.match(row(container, "KSTL")!.textContent!, /\$200.*\+\$80\.00 · \+20%/);
  assert.deepEqual(rows(container).map(one => /KSTL|LUMN/.exec(one.textContent!)![0]), ["KSTL", "LUMN"]);
  assert.match(row(container, "LUMN")!.textContent!, /Cost \$500.*Sold.*−\$250\.00 · −50%/);
  assert.ok(row(container, "KSTL")!.querySelector('[aria-label="PnL card for KSTL"]'));
  assert.ok(row(container, "LUMN")!.querySelector('[aria-label="PnL card for LUMN"]'));
  assert.equal(button(container, /^(Open|Closed)$/), undefined);
  // On a phone the value goes under the name and the PnL is the figure; both are in the row, and the list's width shows one.
  assert.equal(row(container, "KSTL")!.querySelector(".sub.tight")!.textContent, "$200.00");
  assert.equal(row(container, "LUMN")!.querySelector(".sub.tight")!.textContent, "Sold");
  assert.equal(row(container, "KSTL")!.querySelector(".pill")!.textContent, "+20%", "the pill that opens the card");
});

test("a part is never shown as the whole: the row says so when the record is incomplete, behind the wallet, or not read", async (t) => {
  const text = async (assets: SocialPnl["assets"], over: Partial<Read> = {}) =>
    (await mount(<ProfilePositions callsign="kai" hidden={false} read={{ ...held([heldKstl], assets), retry: () => {}, ...over }} />, t)).textContent!;
  const wrong = /[+−]\$\d/;
  for (const asset of [{ ...KSTL, realized_usd: null, total_usd: null }, { ...KSTL, tracked_balance: "999999" }]) {
    const shown = await text([asset]);
    assert.match(shown, /\$200.*PnL incomplete/);
    assert.doesNotMatch(shown, wrong);
  }
  assert.doesNotMatch(await text([]), wrong, "a coin the record does not follow");
  assert.doesNotMatch(await text([], { pnl: { status: "loading" } }), wrong);
  const failed = await text([], { pnl: { status: "error" } });
  assert.match(failed, /\$200.*PnL couldn’t load\..*Try again/);
  assert.doesNotMatch(failed, wrong);
  const syncing = await text([], { pnl: { status: "ready", value: { ...PROFILE_PNL, wallet_sync: { ...PROFILE_PNL.wallet_sync, status: "syncing" } } } });
  assert.match(syncing, /PnL is still syncing/);
  assert.doesNotMatch(syncing, wrong);
});

test("a gain under a cent stays exact while nothing is sold, and a coin that made or lost money is never folded as small", async (t) => {
  const tiny = { ...KSTL, realized_usd: "0.00", unrealized_usd: "0.00", total_usd: "0.00" };
  const priced = coin("KSTL", "0.06", { coin_type: KSTL.coin_type, balance: KSTL.tracked_balance, decimals: 6, value_usd_exact: "0.0620", basis_usd: "0.06", basis_usd_exact: "0.0636", basis_complete: true, pnl_usd: "0.00" });
  assert.match(row(await mount(<ProfilePositions hidden={false} read={held([priced], [tiny])} />, t), "KSTL")!.textContent!, /−(<\$0\.01|\$0\.00\d+)/);
  // A price that moved since the record was read: the row keeps the record's figure, which is the one on its card.
  const moved = coin("KSTL", "120.00", { coin_type: KSTL.coin_type, balance: KSTL.tracked_balance, decimals: 6, basis_usd: "100.00", basis_complete: true, pnl_usd: "20.00" });
  assert.doesNotMatch(row(await mount(<ProfilePositions hidden={false} read={held([moved], [tiny])} />, t), "KSTL")!.textContent!, /[+−]/);
  const left = coin("KSTL", "0.01", { coin_type: KSTL.coin_type, balance: "5", decimals: 6 });
  const folded = await mount(<ProfilePositions hidden={false} read={held([left], [{ ...KSTL, tracked_balance: "5" }])} />, t);
  assert.match(row(folded, "KSTL")!.textContent!, /\+\$80/);
});

test("with nothing held, sold coins still show, and only a record read to its end says there is nothing", async (t) => {
  const empty = async (pnl: Read["pnl"]) => (await mount(<ProfilePositions callsign="kai" hidden={false} read={{ ...held([]), pnl, retry: () => {} }} />, t)).innerHTML;
  const ready = (over: object) => ({ status: "ready", value: { ...PROFILE_PNL, assets: [], ...over } }) as Read["pnl"];
  assert.match(await empty(ready({ assets: [LUMN] })), /LUMN.*Sold/s);
  assert.match(await empty({ status: "loading" }), /aria-label="Loading positions"/);
  assert.match(await empty({ status: "error" }), /Positions couldn’t load\..*Try again/s);
  assert.match(await empty(ready({ wallet_sync: { ...PROFILE_PNL.wallet_sync, status: "syncing" } })), /Syncing positions/);
  assert.match(await empty(ready({ history_complete: false })), /No positions found yet/);
  assert.match(await empty(ready({})), /No positions</);
});

const KSTL_WALLET = `0x${"a".repeat(64)}`;

test("a card made from one wallet's positions says so in its picture and its words; the account's does not", async (t) => {
  const card = async (wallet?: string) => {
    const made: Parameters<typeof replayScope>[0][] = [];
    const container = await mount(<PnlCardDialog value={({ card }) => { made.push(card); return null; }}>
      <ProfilePositions callsign="kai" wallet={wallet} hidden={false} read={held([heldKstl], [KSTL])} />
    </PnlCardDialog>, t);
    await act(async () => container.querySelector<HTMLElement>('[aria-label="PnL card for KSTL"]')!.click());
    return made[0]!;
  };
  const [one, account] = [await card(KSTL_WALLET), await card()];
  for (const read of [pnlCardDescription, pnlCardSvg]) {
    assert.match(read(one), /Wallet · Since launch/);
    assert.doesNotMatch(read(account), /Wallet/);
  }
  assert.deepEqual(replayScope(one), { coin: KSTL.coin_type, trade: "all", wallet: KSTL_WALLET });
  assert.deepEqual(replayScope(account), { coin: KSTL.coin_type, trade: "all" });
});

test("a card needs an account to sign it and every figure of its own coin; another coin's gap does not hide it", async (t) => {
  const gap = { ...LUMN, tracked_balance: "5", basis_usd: null, realized_usd: null, unrealized_usd: null, total_usd: null };
  const coins = [heldKstl, coin("LUMN", "5.00", { coin_type: LUMN.coin_type })];
  const known = await mount(<ProfilePositions callsign="kai" hidden={false} read={held(coins, [KSTL, gap])} />, t);
  assert.ok(row(known, "KSTL")!.querySelector('[aria-label^="PnL card"]'));
  assert.equal(row(known, "LUMN")!.querySelector('[aria-label^="PnL card"]'), null);
  const wallet = await mount(<ProfilePositions hidden={false} read={held(coins, [KSTL, gap])} />, t);
  assert.equal(wallet.querySelector('[aria-label^="PnL card"]'), null);
  assert.equal(frame(wallet).getAttribute("data-action"), null, "no row has an action, so no column waits for one");
  const behind = await mount(<ProfilePositions callsign="kai" hidden={false} read={held([heldKstl], [{ ...KSTL, tracked_balance: "999999" }])} />, t);
  assert.equal(behind.querySelector('[aria-label^="PnL card"]'), null, "no card with a total its row does not show");
});

test("your own row makes its card in one press, with the row's own PnL, and the position stays closed", async (t) => {
  const made: Parameters<typeof pnlCardDescription>[0][] = [];
  const portfolio = { coins: [heldKstl], quickSell: () => ({ onSell: () => {} }) } as never;
  const container = await mount(<PnlCardDialog value={({ card }) => { made.push(card); return null; }}>
    <ProfilePositions callsign="kai" hidden={false} read={held([heldKstl], [{ ...KSTL, invested_usd: "400.00" }, LUMN])} trade={{ portfolio, shown: true }} />
  </PnlCardDialog>, t);
  assert.match(row(container, "KSTL")!.textContent!, /\+\$80\.00/);
  assert.ok(button(container, /^Sell$/), "Sell keeps its place");
  await act(async () => row(container, "KSTL")!.querySelector<HTMLElement>('[aria-label="PnL card for KSTL"]')!.click());
  assert.equal(made[0]!.figures.total_usd, "80.00");
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.ok(row(container, "LUMN")!.querySelector('[aria-label="PnL card for LUMN"]'), "a sold coin has one too");
});

test("a coin that is gone with no known result stays in the list and says so", async (t) => {
  const gone = { ...LUMN, tracked_balance: "0", realized_usd: null, unrealized_usd: null, total_usd: null };
  const container = await mount(<ProfilePositions callsign="kai" hidden={false} read={held([heldKstl], [KSTL, gone])} />, t);
  assert.match(row(container, "LUMN")!.textContent!, /Not held.*PnL incomplete/);
  assert.equal(row(container, "LUMN")!.querySelector('[aria-label^="PnL card"]'), null);
});

test("your row's Sell names its coin to a screen reader", async (t) => {
  const kstl = coin("KSTL", "200.00");
  const portfolio = { coins: [kstl], quickSell: () => ({ onSell: () => {} }) } as never;
  const container = await mount(<ProfilePositions callsign="kai" hidden={false} read={held([kstl])} trade={{ portfolio, shown: true }} />, t);
  assert.equal(button(container, /^Sell$/)?.getAttribute("aria-label"), "Sell KSTL");
});
