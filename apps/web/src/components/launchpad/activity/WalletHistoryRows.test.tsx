import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import type { UseSocialAccount } from "../../social/use-social-account.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { ChartMarketCapSupply } = await import("../chart/chart-market-cap.ts");
const { CoinTradingActivity } = await import("../../social/bonding/CoinPageParts.tsx");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { WalletFilter } = await import("../../blast-ui/blocks/coin/WalletFilter.tsx");
const { SocialAccountContext } = await import("../../social/use-social-account.ts");
const { notifyShellPrefs } = await import("../../blast-ui/use-shell-prefs.ts");

const wallet = "0x" + "1".repeat(64);
const other = "0x" + "2".repeat(64);
const holder = "0x" + "3".repeat(64);
const coin = other + "::test::TEST";
const row = { coin_type: coin, symbol: "TEST", decimals: 0, coin_atoms: "1", quote_type: "0x2::sui::SUI", quote_symbol: "SUI",
  quote_atoms: "2", quote_decimals: 0, kind: "trade_buy", venue: "blast_curve", usd_value: "3", settlement: "wallet" };
const summary = { kind: row.kind, count: 51, coin_atoms: "60", decimals: 0, usd_value: "180", gross: false,
  quote_type: row.quote_type, quote_symbol: "SUI", quote_atoms: "120", quote_decimals: 0 };

function amounts(address: string, older: boolean) {
  if (older) return { coin_atoms: "10", quote_atoms: "20", usd_value: "30" };
  return address === other ? { usd_value: "0.0001" } : {};
}

function walletPage(address: string, older: boolean) {
  const count = address === holder ? 0 : address === other ? 2 : older ? 1 : 50;
  return Response.json({ address, scope: "indexed_blast_trades", market_through: "9", receipts_through: "9",
    trades: Array.from({ length: count }, (_, i) => ({ ...row, id: String(older ? 50 : i), digest: "1".repeat(44),
      timestamp_ms: String(100000 - i), ...amounts(address, older) })),
    ...(!older && { summary: count === 0 ? [] : [address === other ? { ...summary, count, coin_atoms: "2", usd_value: "0.0002", quote_atoms: "4" } : summary] }),
    next: count === 50 ? "coin_page2" : null });
}

test("one wallet loads independently, keeps whole-coin totals across pages and clears without paging the feed", async t => {
  const calls: URL[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.fun");
    const address = url.pathname.includes(wallet) ? wallet : url.pathname.includes(holder) ? holder : other;
    if (!url.pathname.endsWith("/trades")) return Response.json({ address, callsign: null, coins: address === holder ? [{
      coin_type: coin, symbol: "TEST", decimals: 0, balance: "76", value_usd: null, basis_usd: null,
      basis_complete: false, pnl_usd: null, pnl_multiple: null,
    }] : [], pnl: {
      ...PROFILE_PNL, history_complete: false, wallet_sync: { status: "ready", as_of_ms: 123, checkpoint: "9" },
      assets: [{ presale_id: other, symbol: "TEST", icon_url: null, coin_type: coin,
        tracked_balance: "0", basis_usd: "0.00", realized_usd: "-12.00", unrealized_usd: "0.00", total_usd: "-12.00" }],
    } });
    calls.push(url);
    const older = url.searchParams.has("before");
    return walletPage(address, older);
  });
  const client = createTestQueryClient();
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
  const render = (viewer: UseSocialAccount | null) => act(async () => root.render(
    <QueryProvider client={client}><SocialAccountContext value={viewer}><TradeInspection coin={coin} dev={null}>
    <WalletFilter address={wallet} name="@glitch" /><WalletFilter address={other} name="@next" /><WalletFilter address={holder} />
    <ChartMarketCapSupply value={{ atoms: "1000", decimals: 0 }}>
      <CoinTradingActivity defaultTab="trades" coin holders={null} trades={<div data-feed="">Everyone</div>} />
    </ChartMarketCapSupply>
  </TradeInspection></SocialAccountContext></QueryProvider>));
  await render(null);
  const select = (i: number) => act(async () => host.querySelectorAll<HTMLButtonElement>("[data-wallet-filter]")[i]!.click());
  const more = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Show more");
  const totals = () => host.querySelector('[aria-label="Wallet totals for this coin"]')?.textContent ?? "";
  assert.equal(calls.length, 0);
  const panel = host.querySelector<HTMLElement>('[data-activity-panel="trades"]')!;
  panel.scrollTop = 540;
  await select(0);
  assert.equal(panel.scrollTop, 0);
  assert.ok(host.querySelector("[data-feed]")?.closest("[hidden]"));
  await waitFor(() => !!more(), "first 50 trades");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.searchParams.get("coin"), coin);
  assert.ok(calls[0]!.pathname.includes(wallet));
  assert.match(totals(), /51 buys/i);
  assert.match(totals(), /\$180/);
  assert.match(totals(), /\$3K/i);
  await waitFor(() => totals().includes("−$12"), "coin-specific loss after a full exit");
  const first = totals();
  host.setAttribute("data-blast-ui", "");
  host.setAttribute("data-amounts", "hidden");
  await act(async () => notifyShellPrefs());
  const linked = (address: string) => ({
    status: "ready", account: { callsign: "test", wallets: [{ address: holder }, { address }] }, refresh() {},
  } as unknown as UseSocialAccount);
  for (const viewer of [linked(wallet), { status: "loading", account: null, refresh() {} } as const,
    { status: "error", account: null, refresh() {} } as const]) {
    await render(viewer);
    assert.equal(totals().split(HIDDEN_AMOUNT).length - 1, 4);
    assert.doesNotMatch(totals(), /\$180|\$12|TEST|SUI/);
    assert.equal(host.querySelector('[aria-label="Wallet totals for this coin"] [data-direction]'), null);
  }
  await render(linked(other));
  assert.equal(totals(), first, "another trader's public totals remain visible");
  host.removeAttribute("data-amounts");
  await act(async () => notifyShellPrefs());
  await render(null);
  await act(async () => more()!.click());
  await waitFor(() => !more(), "last wallet page");
  assert.equal(calls[1]!.searchParams.get("before"), "coin_page2");
  assert.equal(totals(), first);
  assert.equal(host.querySelectorAll("ol li").length, 51);
  await select(1);
  await waitFor(() => totals().includes("2 buys"), "new wallet");
  assert.equal(more(), undefined);
  assert.equal(host.querySelectorAll("ol li").length, 2);
  assert.doesNotMatch(totals(), /\$180/);
  await select(2);
  await waitFor(() => totals().includes("76"), "transfer-only balance");
  assert.match(totals(), /0 buys/);
  assert.doesNotMatch(totals(), /−\$12/);
  assert.equal(more(), undefined);
  await select(2);
  assert.equal(totals(), "");
  assert.equal(calls.length, 4);
  assert.equal(host.querySelector("[data-feed]")?.closest("[hidden]"), null);
});
