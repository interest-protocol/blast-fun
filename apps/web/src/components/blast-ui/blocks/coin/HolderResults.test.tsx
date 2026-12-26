import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import { HIDDEN_AMOUNT, shortAddress } from "@blast/core/web/format.ts";
import { exactDecimal } from "@blast/core/lib/exact-amount.ts";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { ownKeys } from "./holders-tape.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HolderResults } = await import("./HolderResults.tsx");
const { PoolTraders } = await import("./PoolTraders.tsx");

const dev = { address: "0x" + "d".repeat(64), symbol: "AUG" };
const line = (holding?: Parameters<typeof HolderResults>[0]["dev"]) =>
  renderToStaticMarkup(<HolderResults data={undefined} dev={holding} isError={false} isPending retry={undefined} />);

// The line used to arrive with the balance and leave with the last sale, and the holders jumped each time.
// Jose, 2026-12-23: "use both in both components and label them correctly".
test("a coin whose fee cap moved names the Dev and the launcher, each with its own balance and wallet", () => {
  const launcher = { address: "0x" + "a".repeat(64), symbol: "AUG", balance: BigInt(30), decimals: 0, share: 160 };
  const html = renderToStaticMarkup(<HolderResults data={undefined} dev={{ ...dev, balance: BigInt(1_000), decimals: 0, share: 500 }} launcher={launcher} isError={false} isPending retry={undefined} />);
  assert.match(html, /Dev holding.*0xdddd.*>1K<.*5%.*Launcher holding.*0xaaaa.*>30<.*1\.6%/);
});

test("a coin whose first count is running is loading, never a coin that nobody holds", () => {
  const none = { holders: [], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } };
  const draw = (counting: boolean, isError = false) => renderToStaticMarkup(<HolderResults data={none} isError={isError} isPending={false} counting={counting} retry={() => {}} />);
  assert.match(draw(true), /Holders are loading.*Still counting this coin’s holders\./);
  assert.doesNotMatch(draw(true), /No holders|Try again/);
  assert.match(draw(true, true), /Still counting this coin’s holders\..*Holders delayed\. Showing the last update\..*Try again/, "a refresh that failed still says so");
  assert.match(draw(false), /No holders found/, "a coin from elsewhere may have holders that we do not know");
});

// Jose, 2026-12-26, on a coin without holders: the map "looks nice", the list "a bit weird".
// Fails if the list names a dev without a figure above one grey line again, or hides a dev who does hold some.
test("a Blast coin that nobody holds says only that, as its map does", () => {
  const none = { holders: [], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } };
  const draw = (balance: Partial<NonNullable<Parameters<typeof HolderResults>[0]["dev"]>>) => renderToStaticMarkup(
    <HolderResults launched data={none} dev={{ ...dev, balance: null, ...balance } as Parameters<typeof HolderResults>[0]["dev"]} isError={false} isPending={false}
      mode={{ accounts: false, setAccounts: () => {} }} retry={undefined} />);
  for (const html of [draw({}), draw({ waiting: true }), draw({ balance: 0n, decimals: 0, share: 0 })]) {
    assert.match(html, /data-empty-state.*No holders yet/);
    assert.doesNotMatch(html, /Dev holding|Wallets|—/);
  }
  const held = draw({ balance: 1_000n, decimals: 0, share: 500 });
  assert.match(held, /Dev holding.*1K/);
  assert.doesNotMatch(held, /No holders/);
  const accounts = renderToStaticMarkup(<HolderResults launched data={none} launcher={{ ...dev, balance: 30n, decimals: 0, share: 160 }} isError={false} isPending={false}
    mode={{ accounts: true, setAccounts: () => {} }} retry={undefined} />);
  assert.match(accounts, /Launcher holding.*>30<.*Wallets/, "a launcher who holds some stays, and so does the way back from Accounts");
});

test("a first read that failed names the holders and offers one button, without a code", () => {
  const html = renderToStaticMarkup(<HolderResults data={undefined} isError isPending={false} retry={() => {}} />);
  assert.match(html, /role="alert".*Holders couldn’t load.*<button[^>]*>.*Try again/);
  assert.doesNotMatch(html, /Code:|Retry/);
});

test("the dev's line keeps its place whether the balance is unknown, held or sold", () => {
  assert.match(line({ ...dev, balance: null }), /Dev holding.*—.*No figure/, "a failed read has no figure to wait for");
  const unread = line({ ...dev, balance: null, waiting: true });
  assert.match(unread, /Dev holding.*aria-hidden="true"[^>]*>000\.0K AUG<.*Reading balance/);
  assert.doesNotMatch(unread, /—/, "a dash says there is none, and this one is only on its way");
  assert.match(line({ ...dev, balance: BigInt(1_000), decimals: 0, share: 500 }), /Dev holding.*1K.*AUG.*5%/);
  const sold = line({ ...dev, balance: BigInt(0), decimals: 0, share: 0 });
  assert.match(sold, /Dev holding.*>0<.*AUG/);
  assert.doesNotMatch(sold, /%/, "nothing held has no share to show");
  assert.doesNotMatch(line(), /Dev holding/, "a coin without a known dev has no line");
});

// Jose, 2026-12-23: with balances hidden, a coin page keeps the coin's public figures.
// Fails if the eye covers another wallet's row or holding, or leaves the viewer's own one in sight.
test("while the viewer hides their balances, their own rows and holding hide, and every row until the account is known", async (t) => {
  const page = document.body.appendChild(document.createElement("div"));
  page.setAttribute("data-blast-ui", "");
  page.setAttribute("data-amounts", "hidden");
  const root = createRoot(page);
  t.after(async () => {
    await act(async () => root.unmount());
    page.remove();
  });
  const wallet = (digit: string) => {
    const address = `0x${digit.repeat(64)}`;
    return { type: "address", address, short: shortAddress(address) } as const;
  };
  const account = { type: "account", callsign: "kai", path: "/@kai", display_name: null, x_handle: null, avatar_url: null, verified: false } as const;
  const own = ownKeys({ status: "ready", account: { callsign: "kai", wallets: [{ address: wallet("a").address }] } });
  const unknown = [ownKeys({ status: "loading", account: null }), ownKeys({ status: "error", account: null })];
  const covered = () => [...page.querySelectorAll("[data-ui-row]")].map((row) => row.textContent.includes(HIDDEN_AMOUNT));
  const actors = [account, wallet("a"), wallet("b")];

  const holding = { balance: "100", share_bps: 100, value_usd: "900.00", basis_usd: "300.00", basis_complete: true, average_entry_usd: "3.00", average_buy_usd: "3.00", bought_usd: "300.00", first_buy_ms: 1, pnl_usd: "600.00", pnl_multiple: "3.00", why: null };
  const holders = actors.map((actor) => ({ ...holding, actor })) as unknown as HomeHolderPosition[];
  const named = (digit: string) => ({ address: wallet(digit).address, symbol: "AUG", balance: 1_000n, decimals: 0, share: 500 });
  const showHolders = (viewer: ReturnType<typeof ownKeys>) => act(async () => root.render(<HolderResults own={viewer} data={{ holders, decimals: 0 } as unknown as Parameters<typeof HolderResults>[0]["data"]}
    dev={named("a")} launcher={named("b")} isError={false} isPending={false} retry={undefined} />));
  await showHolders(own);
  assert.deepEqual(covered(), [true, true, false]);
  // The market cap is on the page, so a share is as good as the balance.
  const shares = () => [...page.querySelectorAll("[data-ui-row]")].map((row) => /\d%/.test(row.textContent));
  assert.deepEqual(shares(), [false, false, true]);
  const line = (name: string) => [...page.querySelectorAll("strong")].find((node) => node.textContent === `${name} holding`)?.parentElement?.parentElement?.textContent ?? "";
  assert.ok(line("Dev").includes(HIDDEN_AMOUNT), "the viewer is the Dev");
  assert.doesNotMatch(line("Dev"), /%/);
  assert.match(line("Launcher"), /1K.*5%/);
  for (const viewer of unknown) {
    await showHolders(viewer);
    assert.deepEqual(covered(), [true, true, true]);
    assert.ok(line("Launcher").includes(HIDDEN_AMOUNT));
  }
  await showHolders(ownKeys({ status: "signed_out", account: null }));
  assert.deepEqual(covered(), [false, false, false], "a visitor owns none of them");

  const usd = (value: string) => exactDecimal(value)!;
  const traders = actors.map((actor) => ({ key: actor.type === "account" ? `c:${actor.callsign}` : `w:${actor.address}`, actor, count: 2, bought: usd("9"), sold: usd("5"), total: usd("14") }));
  for (const viewer of unknown) {
    await act(async () => root.render(<PoolTraders rows={traders} own={viewer} />));
    assert.deepEqual(covered(), [true, true, true]);
  }
  await act(async () => root.render(<PoolTraders rows={traders} own={own} />));
  assert.deepEqual(covered(), [true, true, false]);
  assert.match([...page.querySelectorAll("[data-ui-row]")].at(-1)!.textContent, /\$14/);
});
