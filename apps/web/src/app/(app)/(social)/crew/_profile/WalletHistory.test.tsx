import { freshWalletRead, parseWalletSnapshot } from "#web/components/social/profile/wallet-snapshot.ts";
import { PROFILE_PNL } from "../../../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { routedWindow, uniqueReceipts } from "#web/components/social/profile/wallet-trades.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryRefusal } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { WalletHistory } from "./WalletHistory.tsx";

const cutKey = (address: string, list: "trades" | "routed-trades", checkpoint: string) => [...queryKeys.wallets.read(address, list), checkpoint];
const pages = (...all: { next: string | null }[]) => ({ pages: all, pageParams: all.map((_page, index) => index ? all[index - 1]!.next : null) });

test("a refused market takes precedence over an earlier successful wallet response", async () => {
  const client = createTestQueryClient();
  const address = "0x" + "1".repeat(64);
  const queryKey = queryKeys.wallets.read(address, "trades");
  const cached = { pages: [{ trades: [], next: "older" }], pageParams: [null] };
  client.setQueryData(queryKey, cached);
  await assert.rejects(client.fetchQuery({
    queryKey, staleTime: 0,
    queryFn: async () => { throw new QueryRefusal("not_found", { httpStatus: 404 }); },
  }));
  assert.deepEqual(client.getQueryData(queryKey), cached);
  const page = renderToStaticMarkup(withQueryClient(client, <WalletHistory address={address} nowMs={1} />));
  assert.match(page, /Trades couldn’t load/);
  assert.doesNotMatch(page, /No trades yet|Show more|Try again/);
  client.clear();
});

test("older swap pages cannot repeat a receipt already shown", () => {
  const address = "0x" + "1".repeat(64);
  const input = { coin_type: address + "::a::A", atoms: "100" };
  const trade = { payer: address, recipient: address, input, output: input, digest: "A".repeat(44),
    checkpoint: 17, timestamp: "2026-01-01T00:00:00.000Z", net_gas_mist: "1" };
  const first = { address, scope: "single_router_receipts" as const, trades: [trade], skipped: 0, next: null };
  const older = { ...trade, digest: "B".repeat(44) };
  assert.deepEqual(uniqueReceipts([first, { ...first, trades: [] }, { ...first, trades: [trade, older] }]), [trade, older]);
});

test("route coverage follows the cursor across empty pages, overlaps and the exclusive lower bound", () => {
  const address = "0x" + "1".repeat(64);
  const coin = { coin_type: address + "::a::A", atoms: "1" };
  const time = Date.UTC(2026, 1, 10);
  const row = { payer: address, recipient: "0x" + "0".repeat(64), input: coin, output: coin, digest: "A".repeat(44),
    checkpoint: 17, timestamp: new Date(time).toISOString(), net_gas_mist: "1" };
  const first = { address, scope: "single_router_receipts" as const, trades: [row], skipped: 0, next: "a" };
  const empty = { ...first, trades: [], skipped: 25, next: "b" };
  const older = { ...row, timestamp: new Date(time - 1).toISOString(), digest: "B".repeat(44) };
  const pages = [first, empty, { ...first, trades: [row, older], next: "c" }];
  assert.equal(routedWindow([first, empty], time - 1).more, true);
  assert.deepEqual(routedWindow(pages, time - 1, time, "17"), {
    trades: [row], skipped: 26, unknown: 0, extra: 0, external: 1, checked: 28, outside: 1, stalled: false, reachedStart: true, more: false,
  });
  assert.equal(routedWindow(pages, null, time, "16").trades.length, 0);
  assert.equal(routedWindow(pages, null, time - 1).trades.length, 1);
  assert.equal(routedWindow([...pages, first]).stalled, true);
  assert.equal(routedWindow([...pages, first]).more, false);
  assert.equal(routedWindow([{ ...first, trades: [{ ...row, recipient: address }] }]).external, 0);
});

test("an empty page with a cursor is not a finished history", () => {
  const client = createTestQueryClient();
  const address = "0x" + "1".repeat(64);
  const render = (next: string | null) => {
    client.setQueryData(queryKeys.wallets.read(address, "trades"), pages({ trades: [], next } as never));
    return renderToStaticMarkup(withQueryClient(client, <WalletHistory address={address} nowMs={1} />));
  };
  assert.match(render("older"), /Show more/, "the older page is one press away");
  assert.doesNotMatch(render("older"), /No trades yet/);
  assert.doesNotMatch(render(null), /Show more/);
  assert.match(render(null), /data-empty-state=.*?<svg.*?No trades yet/s);
  client.clear();
});

const payer = "0x" + "1".repeat(64);
const start = Date.UTC(2026, 1, 1);
const asset = { coin_type: payer + "::abc::COIN", atoms: "9007199254740993" };
function range(through: number, digest: string, next: number) {
  return { scope: "single_router_history" as const, address: payer, through, skipped: 0, next: payer + "." + next,
    trades: [{ checkpoint: through, timestamp: new Date(start + through).toISOString(), digest,
      payer, recipient: "0x" + "0".repeat(64), input: asset, output: asset, net_gas_mist: "7" }] };
}

test("one list waits for both of its sources, and says when one of them is missing", async () => {
  const client = createTestQueryClient();
  const sync = { checkpoint: "20", as_of_ms: start + 20 };
  const render = () => renderToStaticMarkup(withQueryClient(client, <WalletHistory address={payer} nowMs={start + 20} sync={sync} />));
  const head = range(20, "C".repeat(44), 18);
  client.setQueryData(cutKey(payer, "routed-trades", "20"), pages({ ...head, next: null } as never));
  assert.match(render(), /aria-label="Loading trades"/);
  assert.ok(!render().includes("suiscan"), "a swap never stands alone while the Blast trades are on their way");
  client.setQueryData(cutKey(payer, "trades", "20"), pages({ trades: [], next: null } as never));
  assert.doesNotMatch(render(), /Loading trades|Show more|missing/);
  client.setQueryData(cutKey(payer, "routed-trades", "20"), pages({ ...head, skipped: 1, next: null } as never));
  assert.match(render(), /Some swaps from other apps are missing\./);
  client.setQueryData(cutKey(payer, "routed-trades", "20"), pages({ ...head, trades: [], skipped: 1, next: "older" } as never));
  assert.match(render(), /Some swaps from other apps are missing\..*Show more/s, "nothing to list yet does not hide it");
  client.clear();
});

test("no Blast trades and an unread swap history is a gap with a retry, never an empty wallet", async () => {
  // Without this a render on the server shows a failed read as one about to run again.
  const client = createTestQueryClient({ queries: { retryOnMount: false } });
  client.setQueryData(cutKey(payer, "trades", "20"), pages({ trades: [], next: null } as never));
  await client.fetchInfiniteQuery({
    queryKey: cutKey(payer, "routed-trades", "20"), initialPageParam: null, queryFn: async () => { throw new QueryRefusal("unavailable", { httpStatus: 503 }); },
  }).catch(() => {});
  const html = renderToStaticMarkup(withQueryClient(client, <WalletHistory address={payer} nowMs={1} sync={{ checkpoint: "20", as_of_ms: start + 20 }} />));
  assert.match(html, /Swaps from other apps are missing\..*Try again/s);
  assert.doesNotMatch(html, /No trades yet/);
  client.setQueryData(cutKey(payer, "trades", "20"), pages({ trades: [], next: "older" } as never));
  const paging = renderToStaticMarkup(withQueryClient(client, <WalletHistory address={payer} nowMs={1} sync={{ checkpoint: "20", as_of_ms: start + 20 }} />));
  assert.match(paging, /Swaps from other apps are missing\..*Try again.*Show more/s, "older Blast trades do not cover for it");
  client.clear();
});

const end = start + 30 * 86_400_000;
const month = { address: payer, period: "1m", start_ms: start, daily_usd: [],
  pnl: { ...PROFILE_PNL, period: "1m", wallet_sync: { ...PROFILE_PNL.wallet_sync, checkpoint: "20", as_of_ms: end } } };
const direct = { address: payer, scope: "indexed_blast_trades", market_through: "20", receipts_through: "20", trades: [], next: null };
const row = { ...range(20, "A".repeat(44), 18).trades[0]!, timestamp: new Date(end).toISOString() };
const routes = { address: payer, scope: "single_router_history", through: 20, skipped: 0, next: null, trades: [row] };
const snapshot = { read_at_ms: end, month, direct, routes };

test("a prepared wallet has only the remainder of the original minute", () => {
  const sync = parseWalletSnapshot(snapshot, payer, end)!.month.pnl.wallet_sync;
  assert.equal(freshWalletRead(end, end + 59_999, sync), true);
  assert.equal(freshWalletRead(end, end + 60_000, sync), false);
  assert.equal(freshWalletRead(end, end - 1_001, sync), false);
  assert.equal(freshWalletRead(end + 110_000, end + 119_999, sync), true);
  assert.equal(freshWalletRead(end + 110_000, end + 120_000, sync), false);
});

test("server receipt seeds fail independently and never replace a different or expired month", () => {
  const parse = (patch: object) => parseWalletSnapshot({ ...snapshot, ...patch }, payer, end);
  assert.equal(parse({ read_at_ms: end - 60_000 }), undefined);
  assert.equal(parse({ month: { ...month, start_ms: start + 1 } }), undefined);
  assert.equal(parseWalletSnapshot({ ...snapshot, read_at_ms: end + 119_000 }, payer, end + 120_000), undefined);
  for (const bad of [{ address: "another" }, { next: payer + ".20" }, { next: payer + ".18.opaque" }, { skipped: 1 }, { through: 21 }, { trades: [row, row] },
    { trades: [{ ...row, timestamp: new Date(end - 1).toISOString() }] },
    { trades: [{ ...row, payer: row.recipient }] }, { trades: [{ ...row, timestamp: new Date(start).toISOString() }] }]) {
    const seed = parse({ routes: { ...routes, ...bad } });
    assert.equal(seed?.receipts.routes, null);
    assert.deepEqual(seed?.receipts.direct, direct);
  }
  for (const token of ["invalid", "0:21:0:0:0", "0:20:4294967296:1:0", "0:20:1:2:3.extra"]) {
    assert.equal(parse({ direct: { ...direct, next: payer + ".20.20." + token } })?.receipts.direct, null);
  }
  assert.ok(parse({ direct: { ...direct, next: payer + ".20.20.1:20:1:2:3" } })?.receipts.direct);
  assert.equal(parse({ routes: { ...routes, next: payer + ".18" } })?.receipts.routes?.next, payer + ".18");
  const seed = parse({ direct: { ...direct, market_through: "21" } });
  assert.equal(seed?.receipts.direct, null);
  assert.deepEqual(seed?.receipts.routes?.trades, routes.trades);
});

test("receipts read to an older point on chain never stand in for a newer one", () => {
  const client = createTestQueryClient();
  const { receipts } = parseWalletSnapshot(snapshot, payer, end)!;
  const render = (checkpoint: string) => renderToStaticMarkup(withQueryClient(client,
    <WalletHistory address={payer} nowMs={end} seed={receipts} sync={{ checkpoint, as_of_ms: end }} />));
  assert.ok(render("20").includes(row.digest));
  assert.match(render("30"), /Loading trades/);
  assert.ok(!render("30").includes(row.digest));
  client.clear();
});

test("either half of a prepared wallet read to an older point keeps the list waiting on its own", () => {
  const { receipts } = parseWalletSnapshot(snapshot, payer, end)!;
  const at30 = { direct: { ...receipts.direct!, market_through: "30", receipts_through: "30" }, routes: { ...receipts.routes!, through: 30 } };
  const waits = (seed: object) => {
    const client = createTestQueryClient();
    const html = renderToStaticMarkup(withQueryClient(client,
      <WalletHistory address={payer} nowMs={end} seed={seed as typeof receipts} sync={{ checkpoint: "30", as_of_ms: end }} />));
    client.clear();
    return /Loading trades/.test(html);
  };
  assert.equal(waits(at30), false);
  assert.equal(waits({ ...at30, direct: receipts.direct }), true, "the Blast trades");
  assert.equal(waits({ ...at30, routes: receipts.routes }), true, "the swaps");
});

test("a verified public receipt is present in the server markup behind the device visibility guard", async () => {
  const { WalletView } = await import("./WalletView.tsx");
  const client = createTestQueryClient();
  const seed = parseWalletSnapshot(snapshot, payer, end)!;
  const html = renderToStaticMarkup(withQueryClient(client, <WalletView address={payer} initial={Promise.resolve(null)}
    month={seed.month} receipts={JSON.stringify(seed.receipts)} nowMs={end} />));
  assert.match(html, /hidden="" data-wallet-preview=""/);
  assert.match(html, /Realized/, "the month the server read is behind the same guard");
  assert.ok(html.indexOf("data-wallet-preview") < html.indexOf("Realized"));
  assert.ok(html.includes("suiscan.xyz/mainnet/tx/" + row.digest));
  assert.doesNotMatch(html, /Loading trades/);
  client.clear();
});

test("a wallet opens on its trades only when the server read some, and otherwise on what it holds", async () => {
  const { WalletView } = await import("./WalletView.tsx");
  const opened = (receipts?: object) => {
    const client = createTestQueryClient();
    const html = renderToStaticMarkup(withQueryClient(client, <WalletView address={payer} initial={Promise.resolve(null)}
      receipts={receipts && JSON.stringify(receipts)} nowMs={end} />));
    client.clear();
    return /aria-selected="true"[^>]*>(?:<[^>]*>)*([A-Z][a-z]+)/.exec(html)?.[1];
  };
  assert.equal(opened({ direct, routes }), "Trades");
  assert.equal(opened({ direct, routes: { ...routes, trades: [] } }), "Positions", "nothing traded");
  assert.equal(opened({ direct: null, routes: null }), "Positions", "neither list was read");
  assert.equal(opened(), "Positions", "the server read nothing in time");
});

test("combined scrolling buffers older direct trades until the swap cursor catches up", () => {
  const client = createTestQueryClient();
  const trade = { id: "1", kind: "trade_buy", digest: "B".repeat(44), timestamp_ms: String(start + 12),
    coin_type: asset.coin_type, symbol: "COIN", coin_atoms: "10", decimals: 0, quote_type: "0x2::sui::SUI",
    quote_symbol: "SUI", quote_decimals: 9, quote_atoms: "10", usd_value: null, venue: null, settlement: "wallet" };
  client.setQueryData(cutKey(payer, "trades", "20"), pages({ ...direct, trades: [trade] } as never));
  const key = cutKey(payer, "routed-trades", "20");
  const head = range(20, row.digest, 18);
  const render = () => renderToStaticMarkup(withQueryClient(client,
    <WalletHistory address={payer} nowMs={end} sync={{ checkpoint: "20", as_of_ms: end }} />));
  assert.ok(!render().includes(trade.digest));
  const empty = { ...head, trades: [], skipped: 1, next: payer + ".20.cursor" };
  client.setQueryData(key, { pages: [empty], pageParams: [null] });
  assert.match(render(), /Show more/);
  assert.ok(!render().includes(trade.digest));
  client.setQueryData(key, { pages: [empty, head], pageParams: [null, empty.next] });
  assert.ok(!render().includes(trade.digest));
  const tail = { ...range(18, "C".repeat(44), 10), next: null };
  client.setQueryData(key, { pages: [empty, head, tail], pageParams: [null, empty.next, head.next] });
  const html = render();
  assert.ok(html.includes(row.digest));
  assert.ok(html.indexOf(row.digest) < html.indexOf(tail.trades[0]!.digest));
  assert.ok(html.indexOf(tail.trades[0]!.digest) < html.indexOf(trade.digest));
  assert.doesNotMatch(html, /Show more/);
  client.clear();
});

test("the public first view reserves the shell and shows a real receipt before account controls mount", async () => {
  const { WalletStart } = await import("#web/components/social/profile/WalletStart.tsx");
  const { WalletView } = await import("./WalletView.tsx");
  const client = createTestQueryClient();
  const seed = parseWalletSnapshot(snapshot, payer, end)!;
  const html = renderToStaticMarkup(withQueryClient(client, <WalletStart app={<span>Account</span>}>
    <WalletView address={payer} initial={Promise.resolve(null)} month={seed.month}
      receipts={JSON.stringify(seed.receipts)} nowMs={end} />
  </WalletStart>));
  assert.doesNotMatch(html, />Account</);
  assert.match(html, /<noscript>.*href="\?nojs=1".*<\/noscript>.*inert=""/s);
  assert.match(html, /inert=""/);
  assert.match(html, /hidden="" data-wallet-preview=""/);
  assert.match(html, /elementtiming="wallet-trade"/);
  assert.equal(html.split(row.digest).length - 1, 1);
  client.clear();
});
