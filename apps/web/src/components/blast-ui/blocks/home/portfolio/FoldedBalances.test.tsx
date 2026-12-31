import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopBalance } = await import("../desktop/DesktopPortfolio.tsx");
const { PortfolioWallet } = await import("./PortfolioWallet.tsx");

const noop = () => {};
const held = (symbol: string, dust?: true) => ({ key: `0x1::${symbol}::${symbol}`, symbol, name: symbol, ...(dust && { dust }) });

async function mounted(t: test.TestContext, node: React.ReactNode) {
  const mount = document.body.appendChild(document.createElement("div"));
  mount.dataset.blastUi = "";
  const root = createRoot(mount);
  t.after(async () => {
    await act(async () => root.unmount());
    mount.remove();
  });
  await act(async () => root.render(node));
  return {
    render: (next: React.ReactNode) => act(async () => root.render(next)),
    fold: () => [...document.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")].find((button) => /small balances/.test(button.textContent ?? "")),
    symbols: (selector: string) => [...document.querySelectorAll(selector)].map((node) => node.textContent),
  };
}

const phone = (dust: readonly string[], row: string | null = null) => <PortfolioWallet smallTotal="$0.17" today={null} total="$44.00"
  balances={[...["JOEY", "WAL"].map((symbol) => ({ ...held(symbol), amount: "1", usd: "$22.00" })), ...dust.map((symbol) => ({ ...held(symbol, true), amount: "1", usd: "$0.05" }))]}
  returnPosition={row === null ? undefined : { top: 0, left: 0, row, offset: 0, focus: null }} />;

test("the phone wallet folds its small balances into one line that a press opens and closes", async (t) => {
  const { fold, symbols } = await mounted(t, phone(["DUST", "CRUMB", "SPECK"]));
  assert.equal(fold()?.textContent, "3 small balances$0.17");
  assert.deepEqual(symbols(".wl-sym"), ["JOEY", "WAL"]);
  const seen: (string | null)[] = [];
  t.mock.method(HTMLElement.prototype, "scrollIntoView", function (this: HTMLElement) { seen.push(this.textContent); });
  const line = fold()!;
  line.focus();
  await act(async () => line.click());
  assert.deepEqual(symbols(".wl-sym"), ["JOEY", "WAL", "DUST", "CRUMB", "SPECK"]);
  assert.equal(document.activeElement, fold(), "the line keeps its place and the keyboard's focus");
  await new Promise((done) => requestAnimationFrame(done));
  assert.match(seen[0]!, /SPECK/, "the last coin it opened comes into view");
  assert.match(seen[1]!, /small balances/, "and the line stays there");
  await act(async () => fold()!.click());
  assert.deepEqual(symbols(".wl-sym"), ["JOEY", "WAL"]);
});

test("one small balance keeps its row, as the line would take the same room", async (t) => {
  const { fold, symbols } = await mounted(t, phone(["DUST"]));
  assert.equal(fold(), undefined);
  assert.deepEqual(symbols(".wl-sym"), ["JOEY", "WAL", "DUST"]);
});

test("coming back from a small balance's page finds its row again", async (t) => {
  const { symbols } = await mounted(t, phone(["DUST", "CRUMB"], held("CRUMB").key));
  assert.deepEqual(symbols(".wl-sym"), ["JOEY", "WAL", "DUST", "CRUMB"]);
});

test("coming back while the coins still load opens the fold as the row arrives, and a press then closes it for good", async (t) => {
  const row = held("CRUMB").key;
  const { fold, render, symbols } = await mounted(t, phone([], row));
  assert.deepEqual(symbols(".wl-sym"), ["JOEY", "WAL"]);
  await render(phone(["DUST", "CRUMB"], row));
  assert.deepEqual(symbols(".wl-sym"), ["JOEY", "WAL", "DUST", "CRUMB"]);
  await act(async () => fold()!.click());
  await render(phone(["DUST", "CRUMB", "SPECK"], row));
  assert.deepEqual(symbols(".wl-sym"), ["JOEY", "WAL"]);
});

/** Where Sell all and the fold's line stand in a list, by their words. */
const actions = () => [...document.querySelectorAll("button")].map((button) => button.textContent ?? "").filter((text) => /Sell all|small balances/.test(text));

test("a wallet of small balances alone still offers Sell all, before the line they fold into", async (t) => {
  const balances = ["DUST", "CRUMB"].map((symbol) => ({ ...held(symbol, true), amount: "1", usd: "$0.05" }));
  await mounted(t, <PortfolioWallet balances={balances} onSellAll={noop} sellAll={{ value: " · $0.10" }} smallTotal="$0.10" today={null} total="$0.10" />);
  assert.deepEqual(actions(), ["Sell all · $0.10", "2 small balances$0.10"]);
});

test("the desktop drawer offers Sell all for small balances too", async (t) => {
  const coin = (symbol: string) => ({ ...held(symbol, true), value: "$0.05", gain: null, buy: { label: `Buy ${symbol}` } });
  await mounted(t, <DesktopBalance header={{ value: "$0.10", today: null }} onWallet={noop} tokens={null}
    portfolio={{ today: null, coins: [coin("DUST"), coin("CRUMB")], sellAll: { value: " · $0.10" }, smallTotal: "$0.10", total: "$0.10", page: null, open: true, onPage: noop, onSell: noop, onBuy: noop }} />);
  assert.deepEqual(actions(), ["Sell all · $0.10", "2 small balances$0.10"]);
});

test("the desktop drawer folds the same coins", async (t) => {
  const coin = (symbol: string, dust?: true) => ({ ...held(symbol, dust), value: "$0.05", gain: null, buy: { label: `Buy ${symbol}` } });
  const { fold, symbols } = await mounted(t, <DesktopBalance header={{ value: "$44", today: null }} onWallet={noop} tokens={null}
    portfolio={{ today: null, coins: [coin("JOEY"), coin("DUST", true), coin("CRUMB", true)], smallTotal: "$0.10", total: "$44.00", page: null, open: true, onPage: noop, onSell: noop, onBuy: noop }} />);
  assert.equal(fold()?.textContent, "2 small balances$0.10");
  assert.deepEqual(symbols(".pf-cn b"), ["JOEY"]);
  await act(async () => fold()!.click());
  assert.deepEqual(symbols(".pf-cn b"), ["JOEY", "DUST", "CRUMB"]);
});
