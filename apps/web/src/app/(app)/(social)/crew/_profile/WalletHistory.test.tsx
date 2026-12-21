import { parseWalletSnapshot } from "#web/components/social/profile/wallet-snapshot.ts";
import { PROFILE_PNL } from "../../../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { joinBundle, routedWindow, uniqueReceipts } from "#web/components/social/profile/wallet-trades.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryRefusal } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { WalletHistory } from "./WalletHistory.tsx";

test("a hidden market takes precedence over an earlier successful wallet response", async () => {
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
  const page = renderToStaticMarkup(withQueryClient(client, <WalletHistory address={address} />));
  assert.match(page, /Trade history unavailable/);
  assert.doesNotMatch(page, /Older trades|No indexed|data-empty-state/);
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
  const queryKey = queryKeys.wallets.read(address, "trades");
  const render = (next: string | null) => {
    client.setQueryData(queryKey, { pages: [{ trades: [], next }], pageParams: [null] });
    return renderToStaticMarkup(withQueryClient(client, <WalletHistory address={address} />));
  };
  assert.match(render("older"), /No matches yet/);
  const settled = render(null);
  assert.match(settled, /data-empty-state=.*?<svg.*?No Blast trades this period/s);
  assert.doesNotMatch(settled, /Older trades/);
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

test("a fresh 30D view combines proven ranges and keeps the exclusive boundary out of the list", () => {
  const head = range(20, "head", 18);
  const indexed = [range(18, "older", 10), { ...range(10, "last", 3), skipped: 1 }];
  const page = joinBundle({ head, indexed, before_ms: start }, payer, 20);
  assert.deepEqual(page.trades, [head, ...indexed].flatMap(p => p.trades));
  const result = routedWindow([page], start, start + 20, "20");
  assert.equal(result.external, 3);
  assert.equal(result.skipped, 1);
  assert.equal(result.more, false);
  assert.equal(result.reachedStart, true);
  assert.equal(routedWindow([page], start - 1).more, true);
  assert.equal(routedWindow([page], null).more, true);
  assert.equal(routedWindow([joinBundle({ head, indexed: [], before_ms: start }, payer, 20)], start).more, true);
});

test("contradictory bundle ranges fail closed and cannot displace manual paging", () => {
  const head = range(20, "head", 18);
  const older = range(18, "older", 12);
  for (const bad of [range(17, "gap", 10), range(18, "head", 10), range(18, "cycle", 18),
    { ...older, next: payer + ".12.bad" }, { ...older, trades: range(12, "boundary", 8).trades }, { ...older, address: "another" },
    { ...older, trades: range(19, "future", 12).trades }]) {
    assert.throws(() => joinBundle({ head, indexed: [bad], before_ms: null }, payer, 20));
  }
  const page = joinBundle({ head, indexed: [older], before_ms: start + 30 }, payer, 20);
  assert.equal(page.beforeMs, null);
  assert.equal(page.next, older.next);
});

test("only a coherent head can establish the month boundary, including dense continuations", () => {
  const head = range(20, "head", 18);
  const old = range(19, "old", 18).trades[0]!;
  const read = (page: typeof head) => joinBundle({ head: page, indexed: [], before_ms: null }, payer, 20);
  assert.throws(() => read({ ...head, next: payer + ".20" }));
  assert.throws(() => read({ ...head, trades: [...head.trades, { ...old, checkpoint: 18 }] }));
  assert.throws(() => read({ ...head, trades: [...head.trades, { ...old, timestamp: new Date(start + 21).toISOString() }] }));
  for (const bad of [".0.opaque", ".02.opaque", ".20.?", ".20.", ".20." + "a".repeat(321)]) {
    assert.throws(() => read({ ...head, next: payer + bad }));
  }
  const next = payer + ".20.opaque";
  assert.equal(read({ ...head, next }).next, next);
});

test("the public month opens combined receipts while other histories remain opt-in", () => {
  const client = createTestQueryClient();
  const head = range(20, "example", 18);
  const route = joinBundle({ head, indexed: [range(18, "older", 10)], before_ms: start }, payer, 20);
  const seed = (key: readonly unknown[], page: unknown) => client.setQueryData(key, { pages: [page], pageParams: [null] });
  seed([...queryKeys.wallets.read(payer, "routed-trades"), "20", "month"], route);
  const render = (month: boolean) => renderToStaticMarkup(withQueryClient(client,
    <WalletHistory address={payer} month={month} cut="20" start={start} end={start + 20} />));
  const early = render(true);
  assert.match(early, /aria-label="Loading trades" class="sr-only" role="status">Loading trades/);
  assert.match(early, /Start reached/);
  seed([...queryKeys.wallets.read(payer, "trades"), "20"], { trades: [], next: null });
  assert.doesNotMatch(render(true), /Loading trades/);
  assert.match(render(true), /Start reached/);
  assert.doesNotMatch(render(true), /Load 30 days|Older swaps/);
  assert.match(render(false), /No Blast trades this period/);
  client.clear();
});

const end = start + 30 * 86_400_000;
const month = { address: payer, period: "1m", start_ms: start, daily_usd: [],
  pnl: { ...PROFILE_PNL, period: "1m", wallet_sync: { ...PROFILE_PNL.wallet_sync, checkpoint: "20", as_of_ms: end } } };
const direct = { address: payer, scope: "indexed_blast_trades", market_through: "20", receipts_through: "20", trades: [], next: null };
const row = { ...range(20, "A".repeat(44), 18).trades[0]!, timestamp: new Date(end).toISOString() };
const routes = { address: payer, through: 20, after_ms: start, trades: [row] };
const snapshot = { read_at_ms: end, month, direct, routes };

test("server receipt seeds fail independently and never replace a different or expired month", () => {
  const parse = (patch: object) => parseWalletSnapshot({ ...snapshot, ...patch }, payer, end);
  assert.equal(parse({ read_at_ms: end - 60_000 }), undefined);
  assert.equal(parse({ month: { ...month, start_ms: start + 1 } }), undefined);
  assert.equal(parseWalletSnapshot({ ...snapshot, read_at_ms: end + 119_000 }, payer, end + 120_000), undefined);
  for (const bad of [{ address: "another" }, { after_ms: start + 1 }, { through: 21 }, { trades: [row, row] },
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
  const seed = parse({ direct: { ...direct, market_through: "21" } });
  assert.equal(seed?.receipts.direct, null);
  assert.deepEqual(seed?.receipts.routes?.trades, routes.trades);
});

test("a verified public receipt is present in the server markup behind the device visibility guard", async () => {
  const { WalletView } = await import("./WalletView.tsx");
  const client = createTestQueryClient();
  const seed = parseWalletSnapshot(snapshot, payer, end)!;
  const html = renderToStaticMarkup(withQueryClient(client, <WalletView address={payer} initial={Promise.resolve(null)}
    month={seed.month} receipts={JSON.stringify(seed.receipts)} nowMs={end} />));
  assert.match(html, /hidden="" data-wallet-preview=""/);
  assert.match(html, /Start reached/);
  assert.ok(html.includes("suiscan.xyz/mainnet/tx/" + row.digest));
  assert.doesNotMatch(html, /Loading trades/);
  client.clear();
});
