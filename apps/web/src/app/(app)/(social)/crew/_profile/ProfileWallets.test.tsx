import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { installTestDom, waitFor } from "../../../../../../test/fixtures/social/test-dom.ts";
import { PROFILE_PNL } from "../../../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { PORTFOLIO } from "../../../../../../test/fixtures/workspace/parity-fixtures.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

const { document } = installTestDom();
const { act, Profiler } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
const { HeaderExtrasProvider } = await import("#web/components/blast-ui/header-extras.tsx");
const { ProfileView } = await import("./ProfileView.tsx");
const { ProfileRecordCard } = await import("#web/components/blast-ui/blocks/profile/ProfileRecordCard.tsx");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { useOwnRead } = await import("./use-profile-read.ts");
const { useOwnWallets } = await import("./use-profile-wallets.ts");

/** The wallets behind someone else's profile: which are shown, and what choosing one changes. */

const noop = () => undefined;
const router = { bfcacheId: "profile-wallets-test", back: noop, forward: noop, refresh: noop, push: noop, replace: noop, prefetch: noop };
const wallet = (digit: string) => "0x" + digit.repeat(64);
const total = (total_usd: string) => ({ ...PROFILE_PNL, assets: [], totals: { total_usd, realized_usd: total_usd, unrealized_usd: "0.00" } });

/** Mounts `/@kai` for a visitor; each wallet made what `made` says. */
async function visit(t: TestContext, made: Record<string, string>, { shares = true, before, broken = false, wallet: asked }: { wallet?: string; shares?: boolean; before?: readonly string[]; broken?: boolean } = {}) {
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const reads: URL[] = [];
  const linked = new Set(Object.keys(made));
  const list = { broken };
  const portfolio = { ...PORTFOLIO, wallet_sync: PROFILE_PNL.wallet_sync, coins: [] };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://127.0.0.1");
    reads.push(url);
    const address = /^\/api\/social\/wallets\/(0x[0-9a-f]{64})(\/trades)?$/.exec(url.pathname);
    if (address?.[2]) return Response.json({ address: address[1], scope: "indexed_blast_trades", market_through: "10", receipts_through: "10", trades: [], next: null });
    if (address) return Response.json({ address: address[1], callsign: "kai", coins: [], pnl: total(made[address[1]!]!) });
    if (url.searchParams.has("callsign") && list.broken) return new Response(null, { status: 500 });
    if (url.searchParams.has("callsign")) return Response.json({
      wallets: Object.keys(made).map(() => ({ wallet: null, callsign: "kai", buys: 1, sells: 1, wins: 0, losses: 0 })), trades: [], publicWallets: [...linked], next: null,
    });
    if (url.searchParams.has("wallet")) return Response.json({ wallets: [], trades: [], next: null });
    // The account's totals count the wallets linked now.
    if (url.pathname.endsWith("/profiles/kai/pnl")) return Response.json(total([...linked].reduce((sum, one) => sum + Number(made[one]), 0).toFixed(2)));
    if (url.pathname.endsWith("/profiles/kai/portfolio")) return Response.json(portfolio);
    return new Response(null, { status: 404 });
  });
  client.setQueryData(queryKeys.profiles.read("kai", "portfolio"), shares ? portfolio : PORTFOLIO);
  client.setQueryData(queryKeys.profiles.read("kai", "pnl"), shares ? total("-170.00") : PROFILE_PNL);
  if (before) client.setQueryData(queryKeys.profiles.read("kai", "members"), before.join());
  const host = document.body.appendChild(document.createElement("div"));
  host.setAttribute("data-blast-ui", "");
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
  /** The record as each commit left it: what a visitor could have read, however briefly. */
  const drawn: string[] = [];
  const record = () => host.querySelector('[aria-label="Trading record"]')?.textContent ?? "";
  const profile = { callsign: "kai", display_name: "Kai", avatar_url: null, x_handle: null, verified: false, private: false, portfolio_public: shares };
  await act(async () => root.render(<AppRouterContext value={router}><PathnameContext value="/@kai"><QueryProvider client={client}>
    <HeaderExtrasProvider><Profiler id="page" onRender={() => drawn.push(record())}><ProfileView nowMs={1} profile={profile} wallet={asked} /></Profiler></HeaderExtrasProvider>
  </QueryProvider></PathnameContext></AppRouterContext>));
  const settle = () => act(async () => settleQueries(client));
  await settle();
  const press = async (label: RegExp) => {
    const target = [...host.querySelectorAll<HTMLElement>("button, [role='tab']")].find(one => label.test(one.textContent ?? ""));
    assert.ok(target, `a button for ${label}`);
    await act(async () => target.click());
    await settle();
  };
  return { host, client, linked, reads, settle, press, record, drawn, list };
}

test("several wallets open together, each with what it made; choosing one turns the whole page to it", async (t) => {
  const [a, b] = [wallet("a"), wallet("b")];
  const { host, client, linked, reads, settle, press, record, drawn } = await visit(t, { [a]: "80.00", [b]: "-250.00" });
  const wallets = () => host.querySelector('[aria-label="Wallets"]')?.textContent ?? "";
  assert.match(wallets(), /2 wallets.*0xaaaa….*\+\$80.*0xbbbb….*−\$250/);
  assert.match(record(), /−\$170\.00/, "all of them together first");
  await press(/^0xaaaa/);
  assert.match(record(), /\+\$80\.00/);
  assert.equal([...host.querySelectorAll('[aria-label="Wallets"] [aria-pressed="true"]')].map(one => one.textContent).join(), "0xaaaa…aaaa");
  reads.length = 0;
  await press(/^Trades$/);
  assert.deepEqual([...new Set(reads.filter(url => url.pathname.endsWith("/trades")).map(url => url.pathname.split("/").at(-2)))], [a], "the trades are the chosen wallet's alone");
  // It was unlinked while the page was open: the page, and its total, go back to what is still theirs.
  linked.delete(a);
  drawn.length = 0;
  await act(async () => { client.setQueryData(queryKeys.profiles.read("kai", "wallets"), [b]); });
  await settle();
  assert.match(record(), /−\$250\.00/);
  assert.equal(drawn.some(text => text.includes("170")), false, "not even for a moment");
  assert.equal(host.querySelector('[aria-label="Wallets"]'), null, "one wallet has nothing to switch");
  assert.match(host.querySelector('[aria-label="Wallet"]')!.textContent!, /0xbbbb/);
  assert.doesNotMatch(host.textContent!, /0xaaaa/);
});

test("a wallet's link opens the profile on that wallet, never first on the total; another's wallet chooses nothing", async (t) => {
  const [a, b] = [wallet("a"), wallet("b")];
  const chosen = await visit(t, { [a]: "80.00", [b]: "-250.00" }, { wallet: b });
  assert.match(chosen.record(), /−\$250\.00/);
  assert.equal(chosen.host.querySelector('[aria-label="Wallets"] [aria-pressed="true"]')?.textContent, "0xbbbb…bbbb");
  assert.equal(chosen.drawn.some(text => text.includes("170")), false, "not even for a moment");
  const stranger = await visit(t, { [a]: "80.00", [b]: "-250.00" }, { wallet: wallet("c") });
  assert.match(stranger.record(), /−\$170\.00/);
  assert.equal(stranger.reads.some(url => url.pathname.includes(wallet("c"))), false);
});

test("coming back after a wallet was unlinked never shows the total it was part of", async (t) => {
  const [a, b] = [wallet("a"), wallet("b")];
  const { record, drawn } = await visit(t, { [b]: "-250.00" }, { before: [a, b] });
  assert.match(record(), /−\$250\.00/);
  assert.ok(drawn.length > 1);
  assert.equal(drawn.some(text => text.includes("170")), false);
});

test("a total read while the wallet list failed is counted again once the list answers", async (t) => {
  const [a, b] = [wallet("a"), wallet("b")];
  const { client, linked, list, record, drawn, settle } = await visit(t, { [a]: "80.00", [b]: "-250.00" }, { broken: true });
  assert.match(record(), /−\$170\.00/, "the list is no reason to hide what the account made");
  list.broken = false;
  linked.delete(a);
  drawn.length = 0;
  await act(async () => client.refetchQueries({ queryKey: queryKeys.profiles.read("kai", "wallets") }));
  await settle();
  assert.match(record(), /−\$250\.00/);
  assert.ok(drawn.length);
  assert.doesNotMatch(drawn.at(-1)!, /170/);
});

test("more wallets than fit stay one press away, with search", async (t) => {
  const many = Object.fromEntries([..."123456789"].map(digit => [wallet(digit), digit + ".00"]));
  const { host, press, reads } = await visit(t, many);
  assert.match(host.querySelector('[aria-label="Wallets"]')!.textContent!, /9 wallets.*6 more/);
  assert.equal(new Set(reads.filter(url => /\/wallets\/0x[0-9a-f]+$/.test(url.pathname)).map(url => url.pathname)).size, 3, "the rest read only when the list opens");
  await press(/6 more/);
  const dialog = await waitFor(() => document.querySelector('[role="dialog"]'), "the wallet list");
  assert.equal(dialog.querySelectorAll('[data-slot="data-row"]').length, 9);
  await act(async () => [...dialog.querySelectorAll("button")].find(one => one.textContent === "0x9999…9999")!.click());
  assert.match(host.querySelector('[aria-label="Wallets"]')!.textContent!, /0x9999/, "the chosen one joins the row");
});

test("an account that does not share its portfolio names no wallet and shows no figure the browser still holds", async (t) => {
  const { host, reads, press, record } = await visit(t, { [wallet("a")]: "80.00" }, { shares: false });
  // One line says it. Only what anyone may read has a tab.
  assert.match(host.textContent!, /PnL and trades are private/);
  assert.doesNotMatch(host.textContent!, /\$/);
  assert.deepEqual([...host.querySelectorAll('[role="tab"]')].map(tab => tab.textContent), ["Theses", "Calls"]);
  assert.doesNotMatch(host.textContent!, /No (trades|launches|open positions)/);
  for (const { symbol } of [...PROFILE_PNL.assets, ...PORTFOLIO.coins!]) assert.ok(!host.textContent!.includes(symbol), symbol);
  assert.equal(host.querySelector('[aria-label="Wallets"], [aria-label="Wallet"]'), null);
  assert.equal(reads.some(url => url.searchParams.has("callsign") || /\/wallets\/|\/(pnl|portfolio)$/.test(url.pathname)), false);
});

test("a header wallet the account has not linked shows its own result and says where to link it", async (t) => {
  const [header, linked] = [wallet("a"), wallet("b")];
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const refused: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const { pathname, searchParams } = new URL(String(input), "http://127.0.0.1");
    if (pathname.endsWith("/wallets/" + header)) return Response.json({ address: header, callsign: null, coins: [], pnl: total("80.00") });
    if (pathname.endsWith("/me/pnl") && !searchParams.has("wallet")) return Response.json({ ...total("-250.00"), card: "portfolio" });
    refused.push(pathname + "?" + searchParams);
    return Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 });
  });
  const portfolio = {
    address: header, coins: [], positions: "ready", hidden: false, liveMarks: [], holdingsMessage: null,
    state: { status: "loading" }, retryHoldings: noop, quickSell: noop,
  } as unknown as Parameters<typeof useOwnRead>[0];
  let choose!: (address: string) => void;
  function Record() {
    const wallets = useOwnWallets(header);
    const read = useOwnRead(portfolio, wallets, false);
    choose = wallets.choose;
    return <ProfileRecordCard hidden={false} onLink={read.unlinked ? noop : undefined} period={read.period} pnl={read.pnl} retry={read.retry} wallet={wallets.selected || undefined} />;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
  const account = { status: "ready", account: { callsign: "kai", wallets: [{ address: linked }] }, refresh: noop } as never;
  await act(async () => root.render(<QueryProvider client={client}>
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={async () => "token"}><SocialAccountContext value={account}><Record /></SocialAccountContext></SocialViewerProvider>
  </QueryProvider>));
  const settle = () => act(async () => settleQueries(client));
  await settle();
  assert.match(host.textContent!, /−\$250\.00/, "all wallets: the account's own total");
  assert.doesNotMatch(host.textContent!, /Not linked/);
  await act(async () => choose(header));
  await settle();
  assert.match(host.textContent!, /\+\$80\.00.*Not linked to your account, so your total leaves it out\. Link it in Settings/);
  assert.equal(host.querySelector("#profile-record-link")?.getAttribute("href"), "#settings");
  assert.doesNotMatch(host.textContent!, /not_found|Try again/);
  assert.deepEqual(refused.filter(url => url.includes("wallet=" + header)), [], "the account is not asked for a wallet it would refuse");
});
