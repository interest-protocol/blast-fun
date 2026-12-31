import assert from "node:assert/strict";
import { row as vesting } from "#web/components/blast-ui/blocks/vesting/example-data.ts";
import test, { type TestContext } from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { bagText } = await import("#web/components/blast-ui/blocks/coin/dev-coins.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { askAgain } = await import("#web/components/social/bonding/coin-people.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { DevTab } = await import("./DevTab.tsx");

const DAY = 86_400_000, dev = "0x" + "d".repeat(64);
const id = (n: number) => "0x" + String(n).repeat(64), type = (n: number, name: string) => `${id(n)}::${name.toLowerCase()}::${name}`;
const made = (n: number, symbol: string, more: object = {}) => ({
  pad: "blast", launch_id: id(n), coin_type: type(n, symbol), symbol, icon_url: null, status: "bonding", launched_ms: Date.now() - (n * 15 + .5) * DAY,
  market_cap_usd: "3100.00", ath_market_cap_usd: "18000.00", dev: { share_bps: "0", sold_bps: "10000", last_sell_ms: Date.now() - (n * 15 - 1) * DAY, status: "sold_all" }, ...more,
});
const holding = { address: dev, balance: "400", share_bps: "4", value_usd: "2.00", sold_usd: "0", bought: "400" };

async function open(t: TestContext, answers: Readonly<{ coins?: object; wallet?: object; vestings?: readonly object[] }>, launchId: string | null = id(1), missing = 404) {
  askAgain();
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const { pathname, search } = new URL(String(input), "https://blast.test");
    if (pathname === "/api/vesting") return Response.json({ schedules: answers.vestings ?? [], next: null });
    if (pathname.includes("/pads/")) asked.push(pathname + search);
    const body = pathname.endsWith("/pads/coins") ? answers.coins : pathname.includes("/pads/coins/") ? answers.wallet : undefined;
    return body ? Response.json(body) : Response.json({}, { status: missing });
  });
  const page = dom.document.createElement("div");
  page.dataset.blastUi = "";
  dom.document.body.append(page);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } }), root = createRoot(page);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn={false} callsign={null} getAccessToken={async () => null}>
    <DevTab dev={dev} coinType={type(1, "PICO")} launchId={launchId} />
  </SocialViewerProvider>)));
  await act(async () => settleQueries(client));
  return { asked, page, figures: () => Object.fromEntries([...page.querySelectorAll("dl > div")].map(item => [item.querySelector("dt")!.textContent, item.querySelector("dd")!.textContent])) };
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

test("a dev who never held the coin holds 0%, and one coin is said to be the only one", async t => {
  const { page, figures } = await open(t, { coins: { coins: [made(1, "PICO")], next_offset: null }, wallet: { wallet: null } });
  assert.deepEqual([figures()["Dev holds"], figures()["Dev sold"]], ["0%", "$0"]);
  assert.match(page.textContent!, /This is their only coin on Blast/);
});

test("a server without the dev's coins shows no error, and is not asked again for the same", async t => {
  const { asked, page, figures } = await open(t, {});
  assert.deepEqual(figures(), { "Dev holds": "—", "Dev sold": "—", "Dev locked": "None" });
  assert.equal(page.querySelector('[role="alert"]'), null);
  assert.equal(asked.filter(path => path.includes("creator=")).length, 1);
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
