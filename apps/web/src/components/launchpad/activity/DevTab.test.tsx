import assert from "node:assert/strict";
import { row as vesting } from "#web/components/blast-ui/blocks/vesting/example-data.ts";
import test, { type TestContext } from "node:test";
import { TRADER_PROFILES_PATH } from "@blast/core/web/contracts/trader-profiles.ts";
import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { bagText } = await import("#web/components/blast-ui/blocks/coin/dev-coins.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { askAgain } = await import("#web/components/social/bonding/coin-people.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { DevTab } = await import("./DevTab.tsx");

const DAY = 86_400_000, LAUNCHED = 500, dev = "0x" + "d".repeat(64);
const id = (n: number) => "0x" + String(n).repeat(64), type = (n: number, name: string) => `${id(n)}::${name.toLowerCase()}::${name}`;
const made = (n: number, symbol: string, more: object = {}) => ({
  pad: "blast", launch_id: id(n), coin_type: type(n, symbol), symbol, icon_url: null, status: "bonding", launched_ms: Date.now() - (n * 15 + .5) * DAY,
  market_cap_usd: "3100.00", ath_market_cap_usd: "18000.00", dev: { share_bps: "0", sold_bps: "10000", last_sell_ms: Date.now() - (n * 15 - 1) * DAY, status: "sold_all" }, ...more,
});
const holding = { address: dev, balance: "400", share_bps: "4", value_usd: "2.00", sold_usd: "0", bought: "400", history_known: true };

type Answers = Readonly<{ coins?: object; wallet?: object; vestings?: readonly object[]; /** Each page of the coin's vestings, or null where it fails. */ pages?: readonly (readonly object[] | null)[]; /** Whose the wallet was at that moment. */ named?: (atMs: number) => string | null }>;

/** Each page of the coin's vestings by its cursor; without pages, the first is all there is. */
function vestingsAt(search: string, { pages, vestings = [] }: Pick<Answers, "pages" | "vestings">) {
  const at = Number(new URLSearchParams(search).get("after") ?? 0), schedules = (pages ?? [vestings])[at];
  return schedules ? Response.json({ schedules, next: pages && at + 1 < pages.length ? String(at + 1) : null }) : Response.json({}, { status: 503 });
}

/** Whose each wallet asked about was at the moment asked about. */
function namedAt(search: string, whose: (atMs: number) => string | null) {
  const traders = JSON.parse(new URLSearchParams(search).get("traders")!) as { address: string; timestampMs: number }[];
  return Object.fromEntries(traders.map(({ address, timestampMs }) => {
    const callsign = whose(timestampMs);
    return [`${address}:${timestampMs}`, callsign && { callsign, avatarUrl: null, sharesPortfolio: true }];
  }));
}

async function open(t: TestContext, answers: Answers, launchId: string | null = id(1), missing: number | ((path: string) => Response) = 404) {
  askAgain();
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const { pathname, search } = new URL(String(input), "https://blast.test");
    if (pathname === "/api/vesting") return vestingsAt(search, answers);
    if (pathname === TRADER_PROFILES_PATH && answers.named) return Response.json(namedAt(search, answers.named));
    if (pathname.includes("/pads/")) asked.push(pathname + search);
    const body = pathname.endsWith("/pads/coins") ? answers.coins : pathname.includes("/pads/coins/") ? answers.wallet : undefined;
    return body ? Response.json(body) : typeof missing === "number" ? Response.json({}, { status: missing }) : missing(pathname);
  });
  const page = dom.document.createElement("div");
  page.dataset.blastUi = "";
  dom.document.body.append(page);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } }), root = createRoot(page);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn={false} callsign={null} getAccessToken={async () => null}>
    <TradeInspection coin={null} launchedMs={LAUNCHED} dev={dev}><DevTab dev={dev} coinType={type(1, "PICO")} launchId={launchId} /></TradeInspection>
  </SocialViewerProvider>)));
  await act(async () => settleQueries(client));
  const press = (name: string) => act(async () => { [...page.querySelectorAll("button")].find(button => button.textContent === name)!.click(); await settleQueries(client); });
  return { asked, client, page, press, figures: () => Object.fromEntries([...page.querySelectorAll("dl > div")].map(item => [item.querySelector("dt")!.textContent, item.querySelector("dd")!.textContent])) };
}

test("the Dev tab says what the dev holds and sold, and how each other coin of theirs did", async t => {
  const { page, figures, asked } = await open(t, {
    coins: { coins: [made(1, "PICO"), made(2, "NAP", { status: "graduated", dev: { status: "holds" } }), made(3, "FROGE"), made(4, "OTHER", { pad: "suipump" })], next_offset: null }, wallet: { wallet: holding },
  });
  assert.deepEqual(figures(), { "Dev holds": "0.04%", "Dev sold": "$0", "Dev locked": "None", "Coins made": "3", Graduated: "1 of 3" });
  assert.match(page.textContent!, /Made this coin 15d ago/);
  const rows = [...page.querySelectorAll("ol li")];
  assert.deepEqual(rows.map(row => row.querySelector("b")!.textContent), ["$NAP", "$FROGE"], "neither the coin on the page nor another launchpad's");
  assert.match(rows[0]!.textContent!, /Graduated Yes.*\$3\.1K.*\$18K.*Still holds/);
  assert.match(rows[1]!.textContent!, /Graduated No.*Sold all, day 2/);
  assert.equal(rows[1]!.querySelector("a")!.getAttribute("href"), "/coin/" + encodeURIComponent(type(3, "FROGE")));
  assert.ok(asked.some(path => path.endsWith(`/pads/coins?pad=blast&creator=${dev}&limit=100`)));
});

// Fails if a name the dev had at the launch stands beside something they sold after it was taken back, here or in another coin.
for (const [where, here, elsewhere] of [["no later sale", 900, 900], ["a later sale here", Infinity, 900], ["a later sale of another coin of theirs", 900, Infinity]] as const) test(`the dev is ${where === "no later sale" ? "named with" : "an address after"} ${where}`, async t => {
  const now = Date.now(), at = (when: number) => Math.min(when, now);
  const { page } = await open(t, {
    named: atMs => atMs < now ? "nova" : null, wallet: { wallet: { ...holding, last_action: "sell_part", last_action_ms: at(here) } },
    coins: { coins: [made(1, "PICO"), made(2, "NAP", { dev: { status: "sold_all", last_sell_ms: at(elsewhere) } })], next_offset: null },
  });
  await waitFor(() => /nova/.test(page.textContent!) === (where === "no later sale") && /nova|0xdddd/.test(page.textContent!), "who the dev is");
});

// Fails if a name linked after an earlier coin of theirs launched stands beside what they sold of it.
for (const [linked, named] of [[50, true], [300, false]] as const) test(`a dev whose wallet was linked ${named ? "before" : "after"} their first coin launched is ${named ? "named" : "an address"}`, async t => {
  const { page, asked } = await open(t, {
    named: atMs => atMs >= linked ? "nova" : null, wallet: { wallet: { ...holding, last_action: "buy_more", last_action_ms: 900 } },
    coins: { coins: [made(1, "PICO", { launched_ms: LAUNCHED }), made(2, "NAP", { launched_ms: 100, dev: { status: "sold_all", last_sell_ms: 400 } })], next_offset: null },
  });
  await waitFor(() => /NAP/.test(page.textContent!) && /nova/.test(page.textContent!) === named, "who the dev is");
  assert.ok(asked.length > 0);
});

test("a dev who never held the coin holds 0%, and one coin is said to be the only one", async t => {
  const { page, figures } = await open(t, { coins: { coins: [made(1, "PICO")], next_offset: null }, wallet: { wallet: null } });
  assert.deepEqual([figures()["Dev holds"], figures()["Dev sold"]], ["0%", "$0"]);
  assert.match(page.textContent!, /This is their only coin on Blast/);
});

// Fails if part of a history is told as all they sold.
test("what the dev sold is not said while some of their trades are not known", async t => {
  for (const history_known of [false, undefined]) {
    const wallet = { ...holding, sold_usd: "12.00", history_known };
    const { figures } = await open(t, { coins: { coins: [made(1, "PICO")], next_offset: null }, wallet: { wallet } });
    assert.deepEqual([figures()["Dev holds"], figures()["Dev sold"]], ["0.04%", "—"]);
  }
});

test("a server without the dev's coins shows no error, and is not asked again for the same", async t => {
  const { asked, page, figures } = await open(t, {});
  assert.deepEqual(figures(), { "Dev holds": "—", "Dev sold": "—", "Dev locked": "None" });
  assert.equal(page.querySelector('[role="alert"]'), null);
  assert.equal(asked.filter(path => path.includes("creator=")).length, 1);
});

// Fails if a line of the Dev tab stands with nothing but a dash because the server cannot say it yet.
test("on an API from before the dev's reads, only what its older ones say has a line", async t => {
  const older = (coins: readonly object[]) => (path: string) => path.endsWith("/trades") ? Response.json(trades)
    : path.endsWith("/wallets/" + dev) && !path.includes("/pads/") ? Response.json({ address: dev, callsign: null, pnl: PROFILE_PNL, coins })
    : Response.json({ error: { code: "read_forbidden", message: "" } }, { status: 403 });
  const held = { coin_type: type(1, "PICO"), symbol: "PICO", decimals: 6, balance: "5000000", value_usd: "42.00", basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null };
  const trades = { address: dev, scope: "indexed_blast_trades", trades: [], next: null, summary: [], market_through: "1", receipts_through: "1" };
  const holds = await open(t, {}, id(1), older([held]));
  assert.deepEqual(holds.figures(), { "Dev holds": "$42", "Dev sold": "$0", "Dev locked": "None" });
  const none = await open(t, {}, id(1), older([]));
  assert.deepEqual(none.figures(), { "Dev sold": "$0", "Dev locked": "None" });
  assert.equal(none.page.querySelector('[role="alert"]'), null);
});

// Fails if what the dev holds and sold stands long after a server last said so, on either of its reads.
for (const [api, now] of [["with the dev's reads", true], ["from before them", false]] as const) test(`what the dev holds and sold turns into a dash six minutes after the last answer of an API ${api}`, async t => {
  let down = false;
  const held = { coin_type: type(1, "PICO"), symbol: "PICO", decimals: 6, balance: "5000000", value_usd: "42.00", basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null };
  const answers: readonly (readonly [RegExp, object])[] = [
    ...(now ? [[/\/pads\/coins$/, { coins: [made(1, "PICO"), made(2, "NAP", { dev: { status: "holds" } })], next_offset: null }], [/\/pads\/coins\//, { wallet: holding }]] as const : []),
    [/social\/wallets\/0xd+\/trades$/, { address: dev, scope: "indexed_blast_trades", trades: [], next: null, summary: [], market_through: "1", receipts_through: "1" }],
    [/social\/wallets\/0xd+$/, { address: dev, callsign: null, pnl: PROFILE_PNL, coins: [held] }],
  ];
  const { client, figures, page } = await open(t, {}, id(1), path => {
    if (down) return Response.json({}, { status: 503 });
    const body = answers.find(([asked]) => asked.test(path))?.[1];
    return body ? Response.json(body) : Response.json({ error: { code: "read_forbidden", message: "" } }, { status: 403 });
  });
  const shown = () => [figures()["Dev holds"], figures()["Dev sold"]], start = Date.now(), before = [now ? "0.04%" : "$42", "$0"];
  assert.deepEqual(shown(), before);
  down = true;
  const readAgain = async (after: number) => {
    t.mock.method(Date, "now", () => start + after);
    await act(async () => { await client.refetchQueries(); await settleQueries(client); });
  };
  await readAgain(300_000);
  assert.deepEqual(shown(), before);
  await readAgain(361_000);
  await waitFor(() => shown().every(text => text === "—"), "the figures to go");
  assert.doesNotMatch(page.textContent!, /Still holds/);
});

test("a failed read says so and never reads as zero coins; a coin launched elsewhere has no holding", async t => {
  const failed = await open(t, {}, id(1), 503);
  assert.deepEqual(failed.figures(), { "Dev holds": "—", "Dev sold": "—", "Dev locked": "None", "Coins made": "—", Graduated: "—" });
  assert.ok(failed.page.querySelector('[role="alert"] button'));
  const listed = await open(t, { coins: { coins: [], next_offset: null } }, null);
  assert.deepEqual(listed.figures(), { "Dev locked": "None", "Coins made": "0" });
  assert.match(listed.page.textContent!, /No other coins on Blast/);
});

test("the dev's own bag is told in words", () => {
  const coin = { coinType: "", symbol: "A", iconUrl: null, launchedMs: 0, graduated: false, capUsd: null, highUsd: null, bag: "sold_part", soldBps: 4_499, lastSellMs: 5 } as const;
  assert.equal(bagText(coin), "Sold 44%");
  assert.equal(bagText({ ...coin, soldBps: 12 }), "Sold under 1%");
  assert.equal(bagText({ ...coin, bag: "sold_all", lastSellMs: null }), "Sold all");
  assert.equal(bagText({ ...coin, bag: "sold_all" }), "Sold all, day 1");
  assert.equal(bagText({ ...coin, bag: null }), null);
});

// Fails if a dev's locked coins are told on the Vestings tab alone, or somebody else's are counted as the dev's.
test("the dev's own vestings and the ones they made for others or can take back are listed, and only their own count as locked", async t => {
  const start = Date.now() + 30 * DAY, terms = { kind: "checkpoints", checkpoints: [{ timestamp_ms: String(start), cumulative_amount: vesting.total }] };
  const schedule = (n: number, beneficiary: string, creator: string) => ({ ...vesting, schedule_id: id(n), coin_type: type(1, "PICO"), coin_symbol: "PICO", released: "0", terms, beneficiary, creator, developer: dev });
  const { page, figures } = await open(t, {
    coins: { coins: [made(1, "PICO")], next_offset: null }, wallet: { wallet: holding },
    vestings: [schedule(5, dev, dev), schedule(6, id(7), dev), { ...schedule(4, id(7), id(9)), refund_recipient: dev }, schedule(8, id(9), id(9))],
  });
  assert.equal(figures()["Dev locked"], "100K PICO");
  const listed = [...page.querySelectorAll('ol[aria-label="Vestings"] li')];
  assert.deepEqual(listed.map(item => item.getAttribute("data-stat")), [id(5), id(6), id(4)]);
  assert.match(listed[0]!.textContent!, /Locked 100K PICO/);
  assert.equal(listed[0]!.querySelector('a[aria-label="Open this vesting"]')!.getAttribute("href"), "/vesting/" + id(5));
});

// Fails if a dev's vesting past the pages read at first is left out without a word.
test("vestings not looked through yet are said to be, with the way to them", async t => {
  const other = (n: number) => ({ ...vesting, schedule_id: "0x" + n.toString(16).padStart(64, "0"), beneficiary: id(9), creator: id(9), refund_recipient: null, developer: null });
  const theirs = { ...other(99), beneficiary: dev };
  const { page, press, figures } = await open(t, { pages: [[other(1)], [other(2)], [other(3)], [other(4)], [other(5)], [theirs]] });
  assert.match(page.textContent!, /Only this coin’s first 5 vestings are checked/);
  assert.equal(figures()["Dev locked"], "—");
  await press("Check more");
  assert.equal(page.querySelectorAll('ol[aria-label="Vestings"] li').length, 1);
  assert.doesNotMatch(page.textContent!, /are checked/);
  const failed = await open(t, { pages: [[theirs], null] });
  assert.equal(failed.page.querySelectorAll('ol[aria-label="Vestings"] li').length, 1);
  assert.match(failed.page.textContent!, /Not all of this coin’s vestings could load/);
  assert.equal(failed.figures()["Dev locked"], "—");
});
