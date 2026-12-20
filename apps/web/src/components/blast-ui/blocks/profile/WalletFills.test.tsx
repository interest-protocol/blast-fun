import { installTestDom, testEvent } from "../../../../../test/fixtures/social/test-dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { receiptCoins } from "./receipt-coins.ts";
import { loadedGas, receiptTimeline } from "./wallet-research.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BLAST_V1_COINS, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";
const dom = installTestDom();
const { ReceiptList, RoutedFills, WalletFills } = await import("./WalletFills.tsx");

const buy = {
  id: "1", kind: "trade_buy", digest: "A".repeat(44), timestamp_ms: "1767225600123",
  coin_type: "0x" + "1".repeat(64) + "::test::TEST", symbol: "TEST", coin_atoms: "16000000000000001", decimals: 9,
  quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, quote_atoms: "48589509",
  usd_value: "0.001", venue: null, settlement: "wallet",
} as const;

test("multiple fills sharing a receipt keep their sides, exact amounts and UTC timestamp", () => {
  const page = renderToStaticMarkup(<WalletFills trades={[buy, { ...buy, id: "2", kind: "trade_sell", settlement: "gross" }]} />);
  assert.equal(page.split("<details>").length, 3);
  assert.match(page, /2026-01-01 00:00:00.123 UTC/);
  assert.match(page, /16,000,000.000000001 TEST/);
  assert.match(page, /0.048589509 SUI/);
  assert.match(page, /&lt;\$0.01/);
  assert.match(page, /Bought/);
  assert.match(page, /Sold/);
  assert.match(page, /Gross trade amount/);
  assert.equal(page.match(/target="_blank"/g)?.length, 2);
});

test("unknown units and missing historical prices never render as zeros", () => {
  const fill = { ...buy, quote_decimals: null, usd_value: null, timestamp_ms: "9".repeat(30) };
  const page = renderToStaticMarkup(<WalletFills trades={[fill]} />);
  assert.match(page, /48,589,509 atoms/);
  assert.match(page, /USD price unavailable/);
  assert.match(page, /Time unavailable/);
  assert.doesNotMatch(page, /\$0.00|NaN|Invalid Date/);
});

const routed = {
  digest: "A".repeat(44), timestamp: "2026-01-01T00:00:00.123Z", payer: "0x" + "1".repeat(64),
  recipient: "0x" + "0".repeat(64), checkpoint: 9000000, net_gas_mist: "100000",
  input: { coin_type: SUI_POOL_QUOTE.coinType, atoms: "48589509" },
  output: { coin_type: BLAST_V1_COINS[0].coinType, atoms: "106451341031" },
};
test("an external delivery shows the payer, actual destination and full receipt without a profit figure", () => {
  const page = renderToStaticMarkup(<RoutedFills trades={[routed]} />);
  assert.match(page, /To 0x0/);
  assert.match(page, /0.048589509 SUI/);
  assert.match(page, /106.451341031/);
  assert.match(page, /The payer received none/);
  assert.match(page, /2026-01-01 00:00:00.123 UTC/);
  assert.match(page, /0.0001 SUI/);
  assert.match(page, /Copy payer address/);
  assert.match(page, /target="_blank"/);
  assert.doesNotMatch(page, /burn|PnL|profit/i);
});

test("direct receipts, other wallets and unknown tokens show distinct units and destinations", () => {
  const other = "0x" + "2".repeat(64);
  const page = renderToStaticMarkup(<RoutedFills trades={[
    { ...routed, recipient: routed.payer, net_gas_mist: "-1000" },
    { ...routed, digest: "B".repeat(44), recipient: other, output: { coin_type: buy.coin_type, atoms: "9007199254740993" } },
  ]} />);
  assert.match(page, /To this wallet/);
  assert.match(page, /Net rebate/);
  assert.match(page, /9,007,199,254,740,993 atoms/);
  assert.ok(page.includes("/wallet/" + other));
  assert.ok(page.includes(buy.coin_type));
});

test("an unlisted token cannot borrow the SUI label", () => {
  const imitation = routed.payer + "::sui::SUI";
  const page = renderToStaticMarkup(<RoutedFills trades={[{ ...routed, output: { coin_type: imitation, atoms: "1" } }]} />);
  assert.match(page.replace(/<[^>]*>/g, ""), /Buy Unlisted · 0x1111/);
  assert.doesNotMatch(page, /Buy SUI/);
  assert.ok(page.includes(imitation));
});

test("overlap adds route evidence once without hiding sibling fills", () => {
  const groups = receiptTimeline([buy, buy, { ...buy, id: "2" }], [routed, routed, {
    ...routed, digest: "B".repeat(44), timestamp: "2026-01-02T00:00:00.000Z",
  }]);
  assert.equal(groups.length, 2);
  assert.equal(loadedGas(groups), "Net gas · 0.0002 SUI across 2 routed receipts");
  assert.equal(groups[0]?.digest, "B".repeat(44));
  assert.deepEqual(groups[1]?.fills.map(fill => fill.id), ["1", "2"]);
  const page = renderToStaticMarkup(<ReceiptList groups={groups} address={routed.payer} />);
  assert.equal(page.match(/Route details/g)?.length, 1);
  assert.equal(page.match(/Bought/g)?.length, 2);
  assert.equal(page.match(/Delivered/g)?.length, 2);
});

test("deep receipt history bounds rendered rows and keeps the oldest range reachable", () => {
  const routes = Array.from({ length: 205 }, (_, i) => ({
    ...routed, digest: String(i).padStart(44, "A"), timestamp: new Date(Date.UTC(2026, 0, 1) - i * 60_000).toISOString(),
  }));
  const page = renderToStaticMarkup(<ReceiptList groups={receiptTimeline([], routes)} address={routed.payer} />);
  assert.equal(page.match(/The payer received none/g)?.length, 100);
  assert.match(page, /2025-12-31 UTC">201–205 · 31 Dec/);
  assert.match(page, /2026-01-01 UTC"[^>]*>1–100 · 1 Jan/);
});

test("a router output without a balance credit never implies a transfer or a position", () => {
  const partial = { ...routed, recipient: null, evidence: "output_unconfirmed" as const };
  const page = renderToStaticMarkup(<ReceiptList groups={receiptTimeline([], [partial])} address={routed.payer} />);
  assert.match(page, /Recipient unknown/);
  assert.match(page, /Router output/);
  assert.doesNotMatch(page, /Delivered|Received|To 0x0|The payer received|To this wallet|View recipient/);
  const extra = { ...routed, evidence: "extra_credit" as const, extra_credit: { ...routed.input, atoms: "200" }, paid_atoms: routed.input.atoms, extra_recipient: routed.recipient };
  const details = renderToStaticMarkup(<ReceiptList groups={receiptTimeline([], [extra])} address={routed.payer} />);
  assert.match(details, /To 0x0 · Extra credit/);
  assert.match(details, /0.0000002 SUI/);
  assert.match(details, /Trading fee unavailable/);
});

test("filtering by type preserves sibling fills, separates lookalikes and omits incidental credits", () => {
  const sibling = { ...buy, id: "2", coin_type: buy.coin_type.replace("::test::", "::other::") };
  const same = { ...buy, id: "3" };
  const extra = { ...routed, digest: buy.digest, evidence: "extra_credit" as const, paid_atoms: routed.input.atoms,
    extra_credit: { coin_type: "0x3::other::CREDIT", atoms: "1" }, extra_recipient: routed.recipient };
  const groups = receiptTimeline([buy, sibling, same], [extra]);
  const coins = receiptCoins(groups);
  assert.equal(coins.size, 3);
  assert.equal(new Set([...coins.values()].map(coin => coin.label)).size, 3);
  for (const coin of coins.values()) {
    assert.equal(coin.receipts.length, 1);
    assert.deepEqual(coin.receipts[0]?.fills.map(fill => fill.id), ["1", "2", "3"]);
    assert.ok(!coin.type.includes("CREDIT"));
  }
  const page = renderToStaticMarkup(<ReceiptList groups={groups} address={routed.payer} />);
  assert.match(page, /Filter loaded receipts by coin/);
  assert.match(page, /All coins/);
});

test("a missing coin clears its filter and older range before it returns", async t => {
  const mount = document.body.appendChild(document.createElement("main"));
  mount.setAttribute("data-blast-ui", "");
  const root = createRoot(mount);
  t.after(() => {
    act(() => root.unmount());
    mount.remove();
  });
  const rows = Array.from({ length: 101 }, (_, i) => ({ ...routed, digest: String(i).padStart(44, "B") }));
  const render = async (many: boolean) => act(async () => root.render(
    <ReceiptList groups={receiptTimeline([buy], many ? rows : [])} address={routed.payer} />,
  ));
  const choose = async (index: number, value: string) => act(async () => {
    const field = mount.querySelectorAll("select")[index]!;
    field.value = value;
    field.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  await render(true);
  const picker = mount.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
  await act(async () => {
    picker.dispatchEvent(testEvent("pointerdown", { button: 0, pointerType: "mouse" }));
    picker.dispatchEvent(testEvent("mousedown", { button: 0 }));
    picker.focus();
    picker.dispatchEvent(testEvent("pointerup", { button: 0, pointerType: "mouse" }));
    picker.dispatchEvent(testEvent("mouseup", { button: 0 }));
    picker.dispatchEvent(testEvent("click", { button: 0, detail: 1 }));
  });
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(row => row.textContent?.includes(BLAST_V1_COINS[0].symbol));
  assert.ok(item);
  assert.ok(item.querySelector('svg[role="img"]'));
  await act(async () => item.click());
  await choose(0, "100");
  assert.equal(mount.querySelectorAll("li details").length, 1);
  await render(false);
  await render(true);
  assert.equal(mount.querySelector('button[aria-haspopup="menu"]')?.textContent, "All coins");
  assert.equal(mount.querySelector("select")?.value, "0");
});
