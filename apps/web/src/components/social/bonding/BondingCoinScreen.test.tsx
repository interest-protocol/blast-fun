import { PriceCurrencySelect } from "#web/components/blast-ui/blocks/coin/PriceCurrencySelect.tsx";
import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import { checkWithdrawal, signedWithdrawal } from "./creator-rewards.ts";
import { BondingCoinScreen, LegacyCoinScreen } from "./BondingCoinScreen.tsx";
import { UntrackedCoinScreen } from "../coins/UntrackedCoinScreen.tsx";
import { CoinExecution } from "#web/components/launchpad/coin/CoinExecution.tsx";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { PromotionRead } from "@blast/core/modules/social/contracts/promotions.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { coinScreenFixture as baseFixture } from "../../../../test/fixtures/social/bonding/coin-screen-fixtures.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE, TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import { coinsByIdsQuery } from "#web/components/social/coin-home/home-client.ts";
import { marketVolume } from "#web/components/social/coin-home/home-model.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { priceQuery } from "#web/components/social/prices/price-client.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { linkTip } from "#web/components/blast-ui/blocks/coin/link-tip.ts";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";

function coinScreenFixture(...args: Parameters<typeof baseFixture>): CoinPage {
  const page = baseFixture(...args);
  if (page.coin.state !== "available") return page;
  return { ...page, coin: { ...page.coin, data: { ...page.coin.data, launcher: page.coin.data.creator, dev: page.coin.data.creator } } };
}

function coinScreen(page: CoinPage, verified = false, charted = true, postQuantum?: string, activityAnchored = false, x = false) {
  return <BondingCoinScreen page={page} marks={{ verified }} activityAnchored={activityAnchored} details={{ tagline: "A permanent coin", iconUrl: "https://example.com/launch.webp", cover: null, links: [], postQuantum, creatorFeeAssignment: x ? { provider: "x", handleAtAssignment: "moon" } : undefined }} slots={{
    chart: charted ? <><PriceCurrencySelect /><p>Chart fixture</p></> : null, execution: <CoinExecution page={page} />,
    activity: <p>Recent trades fixture</p>, holders: <p>Top holders fixture</p>,
    theses: <p>Theses fixture</p>, market: null, overview: null, discovery: null,
  }} />;
}

function render(page: CoinPage, verified = false) {
  return new JSDOM(renderToStaticMarkup(coinScreen(page, verified))).window.document;
}

test("Supply keeps Burn short and explains the graduation estimate on the label", () => {
  const live = render(coinScreenFixture("live"));
  const row = live.querySelector('[data-market-fact="Burn"]');
  const label = row?.querySelector("dt button");
  assert.equal(label?.textContent, "Burn");
  assert.match(label?.getAttribute("aria-label") ?? "", /estimated.*graduation/i);
  assert.match(row?.querySelector("dd")?.textContent ?? "", /%/);
  const graduated = render(coinScreenFixture("migrated"));
  assert.equal(graduated.querySelector('[data-market-fact="Burn"]'), null);
  assert.equal(graduated.querySelector('[data-market-fact="Burned"] dt')?.textContent, "Burned");
});

test("bonding and graduated coins omit Promote while sales are deferred", () => {
  for (const stage of ["live", "migrated"] as const) {
    const doc = render(coinScreenFixture(stage));
    assert.match(doc.body.textContent!, /Chart fixture/);
    assert.equal([...doc.querySelectorAll("button")].some(button => button.textContent === "Promote"), false, stage);
  }
});

/** The row under the chart as a desktop shows it: the stylesheet hides there the figures its header carries. */
function desktopRow(overview: Element): string {
  return [...overview.querySelectorAll("[data-market-fact]:not([data-in-header])")].map((cell) => cell.textContent).join("");
}

test("graduated page leads with venue economics instead of the emptied curve", () => {
  const page = coinScreenFixture();
  const doc = render(page);
  const overview = doc.querySelector('[aria-label="Market overview"]')!;
  // While the dollar rate is read, a coin with a supply leads with its market cap as a dash; the price waits under it.
  assert.match(doc.body.textContent!, /Market cap00\.0K.*Price 00\.0K.*24h volume.*Holders.*Chart fixture.*Liquidity.*FDV.*\$53\.9K/);
  // Volume, liquidity and holders ride the header with the cap and the price; the row under the chart keeps the rest,
  // with FDV last: Supply left it for the Tokenomics card.
  assert.match(doc.querySelector("[data-header-facts]")!.textContent!, /^24h volume.*Liquidity.*Holders.*ATH.*Supply/);
  assert.match(desktopRow(overview), /^Buyers.*Top.*FDV/);
  assert.doesNotMatch(desktopRow(overview), /24h volume|Liquidity|Holders/);
  // The server cannot know it draws for a phone, whose row has all six from the first frame.
  assert.match(overview.textContent!, /^Liquidity.*24h volume.*Holders.*Buyers.*Top.*FDV/);
  assert.doesNotMatch(overview.textContent!, /Supply1B/);
  assert.ok(page.coin.state === "available");
  const tag = doc.querySelector('[data-coin-chart-header] button[aria-label$="Copy full coin address"]')?.parentElement;
  assert.equal(tag?.textContent, "Coin 0x3f1e…::" + page.coin.data.coinType?.split("::").at(-1)?.slice(-7));
  const header = doc.querySelector("[data-coin-chart-header]")!;
  assert.ok(header.querySelector('button[aria-label^="Dev "]'));
  assert.doesNotMatch(header.textContent!, /Suiscan|Description|Created by|Copy link/);
  assert.equal(header.querySelector('[aria-label="Token details"]'), null);
  // The explorer is an icon among the coin's links: its name is spoken, never written in the header.
  assert.equal(header.querySelectorAll('a[href*="/mainnet/coin/"]').length, 1);
  assert.ok(doc.querySelector('[aria-label="Coin details"] time[datetime]'));
  assert.equal(doc.querySelector('[role="progressbar"]'), null);
  assert.doesNotMatch(doc.body.textContent!, /to graduate|Locked forever|Graduates to|Starting liquidity/);
  assert.match(doc.body.textContent!, /Graduated/);
  assert.equal(doc.querySelector('[aria-label="Launch progress"]'), null);
  const history = doc.querySelector('[aria-label="Launch history"]')!;
  assert.match(history.textContent!, /Launch history.*Graduated.*Graduation target/);
  assert.ok(history.querySelector(":scope > dl"));
  assert.equal(history.querySelector("details, h3 button, :scope > button[aria-expanded]"), null);
  const supply = doc.querySelector('[data-kind="supply"]')!;
  assert.match(supply.textContent!, /Sold on the curve/);
  assert.doesNotMatch(supply.textContent!, /Curve sales|Rewards & history/);
});

test("the post-quantum badge opens the coin publication transaction and keeps the verified check", () => {
  const page = coinScreenFixture();
  const digest = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";
  const doc = new JSDOM(renderToStaticMarkup(coinScreen(page, true, true, digest))).window.document;
  const selector = "a.coinPostQuantumLink";
  const publicationLink = doc.querySelector<HTMLAnchorElement>(selector);
  assert.equal(publicationLink?.href, `https://suiscan.xyz/mainnet/tx/${digest}`);
  assert.equal(publicationLink?.target, "_blank");
  assert.match(publicationLink?.ariaLabel ?? "", /^Post-quantum publishing\. View .+ publication transaction$/);
  assert.ok(publicationLink?.relList.contains("noopener"));
  // Inline, the atom is one of the row's glyph controls, not a bordered button.
  assert.ok(publicationLink?.matches(".coinPostQuantumLink:not(.k-btn, .raised)"));
  assert.ok(publicationLink?.querySelector("svg.coinPostQuantum"));
  assert.ok(doc.querySelector('svg[aria-label="Verified"]'));
  assert.equal(publicationLink?.parentElement?.closest("a, button"), null);
  assert.equal(render(page, true).querySelector(selector), null);
});

test("a direct coin link does not suggest a list the visitor never opened", () => {
  for (const state of ["live", "migrated"] as const) {
    assert.equal(render(coinScreenFixture(state)).querySelector('[data-page-return="header"]'), null);
  }
});

test("the creator byline uses the wallet’s SuiNS name when available", () => {
  const page = coinScreenFixture();
  const creator = '[data-coin-chart-header] .creator';
  const named = render({ ...page, creatorName: "creator.sui" }).querySelector(creator);
  const unnamed = render(page).querySelector(creator);
  assert.equal(named?.textContent, "Dev creator.sui");
  assert.equal(unnamed?.textContent, "Dev 0x5e9f…0b17");
  assert.ok(page.coin.state === "available");
  assert.ok(named?.querySelector('button[aria-label="Dev creator.sui. Copy dev wallet address"]'));
  assert.ok(!named?.innerHTML.includes(page.coin.data.creator!));
});

test("the byline shows the public launch wallet for unclaimed Blast creator rights", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.coin.state === "available" && page.fresh.status === "read");
  const launcher = page.coin.data.creator!;
  const unclaimed = {
    ...page,
    coin: { ...page.coin, data: { ...page.coin.data, creator: null, creatorSource: null, launcher } },
    fresh: { ...page.fresh, launch: { ...page.fresh.launch, creatorRecipient: { kind: "account" as const, accountCommitment: new Uint8Array(32).fill(0xab) } } },
  };
  const selector = '[data-coin-chart-header] .creator';
  const byline = render(unclaimed).querySelector(selector);
  assert.equal(byline?.textContent, "Dev 0x5e9f…0b17");
  assert.ok(byline?.querySelector('button[aria-label="Dev 0x5e9f…0b17. Copy dev wallet address"]'));
  assert.ok(!byline?.innerHTML.includes(launcher));

  const missing = render({ ...unclaimed, coin: { ...unclaimed.coin, data: { ...unclaimed.coin.data, launcher: null, dev: null } } }).querySelector(selector);
  assert.equal(missing, null);
});

test("Dev starts as the launcher while the named recipient has no cap", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.coin.state === "available" && page.fresh.status === "read");
  const address = page.coin.data.creator!;
  const doc = render({
    ...page,
    coin: { ...page.coin, data: { ...page.coin.data, creator: null, creatorSource: null, launcher: `0x${"a".repeat(64)}`, dev: `0x${"a".repeat(64)}` } },
    fresh: { ...page.fresh, launch: { ...page.fresh.launch, creatorRecipient: { kind: "address", address } } },
  });
  const creator = doc.querySelector('[data-coin-chart-header] .creator');
  assert.equal(creator?.textContent, "Dev 0xaaaa…aaaa");
  assert.ok(!creator?.innerHTML.includes(address));
});

test("a transfer moves Dev without carrying over the original name or crediting the ticket worker", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.coin.state === "available");
  const coin = page.coin;
  const byline = (dev: string | null) => render({ ...page, creatorName: "old.sui", coin: { ...coin,
    data: { ...coin.data, ticketCreator: "0x" + "b".repeat(64), launcher: "0x" + "a".repeat(64), dev, feeCapOwner: dev },
  } }).querySelector('[data-coin-chart-header] .creator')?.textContent;
  assert.equal(byline("0x" + "c".repeat(64)), "Dev 0xcccc…cccc");
  assert.equal(byline(null), "Launcher 0xaaaa…aaaa");
});

test("Dev and Coin open tooltips on focus and copy the full wallet and coin type", async (t) => {
  const { document, window } = installTestDom();
  const { createRoot } = await import("react-dom/client");
  const page = coinScreenFixture();
  assert.ok(page.coin.state === "available" && page.coin.data.creator);
  const copies: string[] = [];
  const writeText = async (address: string) => { copies.push(address); };
  Object.defineProperty(window.navigator, "clipboard", { value: { writeText }, configurable: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(coinScreen({ ...page, creatorName: "creator.sui" })));
  const button = container.querySelector<HTMLButtonElement>('button[aria-label$="Copy dev wallet address"]');
  assert.ok(button);
  assert.ok(button.querySelector("svg"));
  const byline = [...button.querySelectorAll("span")].find((span) => span.textContent === "Dev creator.sui");
  assert.ok(byline);
  await act(async () => button.focus());
  assert.ok(button.hasAttribute("data-popup-open"));
  assert.equal(button.title, "");
  const tag = container.querySelector<HTMLButtonElement>('[data-coin-addresses] button[aria-label$="Copy full coin address"]');
  assert.equal(container.querySelector("[data-coin-addresses] [popovertarget]"), null);
  assert.ok(tag);
  await act(async () => tag.focus());
  assert.ok(tag.hasAttribute("data-popup-open"));
  assert.equal(tag.title, "");
  // "Copied" goes away by a timer, which a slow machine would reach before the line that reads it.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await act(async () => byline.click());
  assert.deepEqual(copies, [page.coin.data.creator]);
  assert.equal(button.getAttribute("aria-label"), "Copied");
  await act(async () => tag.click());
  assert.deepEqual(copies, [page.coin.data.creator, page.coin.data.coinType]);
  assert.equal(tag.getAttribute("aria-label"), "Copied");
});

test("Copy link gives the coin's bought name to everybody while it is paid for, and its short link before, after and where names are off", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const page = coinScreenFixture();
  assert.ok(page.coin.state === "available" && page.coin.data.coinType && page.curve.state === "available");
  const key = page.coin.data.coinType;
  const client = createTestQueryClient();
  client.setQueryData(priceQuery({ kind: "coin", id: quotePriceType(page.curve.data.launch.quoteType), window: "1h" }).queryKey, { price_usd: null, price_as_of_ms: Date.now() } as never);
  t.after(() => { client.clear(); });
  const own = (name: string, left: number) => client.setQueryData(["coin-name", key], { sale: null, offer: null, name: { name, coin_key: key, ends_at_ms: Date.now() + left } });
  const button = () => JSDOM.fragment(renderToStaticMarkup(withQueryClient(client, coinScreen(page)))).querySelector('[data-coin-chips] button[aria-label^="Copy link"]')!;
  const site = linkTip("Copy link", SITE_ORIGIN) + "/coin/";
  own("quark", 60_000);
  assert.equal(button().getAttribute("aria-label"), site + "quark");
  own("quark", 0);
  const short = button().getAttribute("aria-label")!;
  assert.ok(short.startsWith(site) && !short.endsWith("/quark"), "an ended name");
  client.removeQueries({ queryKey: ["coin-name"] });
  assert.equal(button().getAttribute("aria-label"), short, "a name still being read");
  assert.equal(button().hasAttribute("disabled"), false);
});

test("the assigned X handle needs claimed creator rights and a fee withdrawal", () => {
  const page = coinScreenFixture();
  assert.ok(page.coin.state === "available" && page.coin.data.creator);
  const coin = page.coin;
  const client = createTestQueryClient();
  function header(source: "claim" | "address", claimed: bigint, dev = coin.data.dev) {
    client.setQueryData([...queryKeys.public, "creator-fees", page.launchId, undefined, undefined], {
      creator: { meme: { accrued: 0n, outstanding: 0n, claimed: 0n }, quote: { accrued: claimed, outstanding: 0n, claimed } },
    });
    const coinPage = { ...page, coin: { ...coin, data: { ...coin.data, dev, creatorSource: source } } };
    const screen = coinScreen(coinPage, false, true, undefined, false, true);
    return JSDOM.fragment(renderToStaticMarkup(withQueryClient(client, screen))).querySelector("[data-coin-addresses]")!.textContent!;
  }
  assert.doesNotMatch(header("address", 1n), /@moon/);
  assert.doesNotMatch(header("claim", 0n), /@moon/);
  assert.doesNotMatch(header("claim", 1n), /@moon/);
  const event = { actor: coin.data.creator!, kind: "creator_fees_claimed" as const, amounts: { meme: 0n, quote: 1n } };
  assert.equal(signedWithdrawal(event, "someone else"), false);
  assert.equal(signedWithdrawal({ ...event, kind: "owner_balances_claimed" }, event.actor), true);
  assert.equal(signedWithdrawal({ ...event, kind: "protocol_fees_claimed" }, event.actor), false);
  client.setQueryData([...queryKeys.public, "coin-withdrawal", page.launchId, undefined, undefined, event.actor], signedWithdrawal(event, event.actor));
  assert.ok(page.curve.state === "available");
  const author = ["coin-dev-profile", event.actor, "now"];
  assert.doesNotMatch(header("claim", 1n), /@moon/, "the X handle waits for the dev's profile");
  client.setQueryData(author, null);
  const unnamed = header("claim", 1n);
  assert.match(unnamed, /Dev @moon$/);
  // The dev's profile takes the handle's place and names the fees by themselves: behind the dev, where they move nothing.
  client.setQueryData(author, { callsign: "nova", avatarUrl: null });
  assert.match(header("claim", 1n), /Dev @nova.*Fees @moon$/);
  const other = `0x${"ab".repeat(32)}`;
  assert.doesNotMatch(header("claim", 1n, other), /@moon/);
  client.setQueryData(["coin-dev-profile", other, "now"], null);
  assert.match(header("claim", 1n, other), /Dev 0xabab.*Fees @moon$/, "fees that go to someone else follow a dev without a profile");
  client.clear();
});

for (const symbol of ["OLDIE", "BROOK"]) test(`on the pool coin ${symbol} Promote keeps its place in the header while its read is on its way`, () => {
  const coin = indexedPoolCoin(listedType(symbol))!;
  const header = (offer: PromotionRead["offer"] | "pending", home?: "listed" | "missing", author: { callsign: string; avatarUrl: null } | null = null) => {
    const client = createTestQueryClient();
    if ("dev" in coin) client.setQueryData(["coin-dev-profile", coin.dev, "now"], author);
    if (offer !== "pending") client.setQueryData(["coin-promotion", coin.coinType], { ends_at_ms: null, offer });
    client.setQueryData(["coin-name", coin.coinType], { sale: null, offer: null, name: null });
    if (home) client.setQueryData(coinsByIdsQuery([coin.coinType], "24h", undefined, "row").queryKey, {
      coins: home === "listed" ? [{ ...fixtureMarket(), coin_type: coin.coinType, launched_ms: Date.UTC(2025, 7, 13) }] : [], missing: [], clock_ms: 0, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 }, pool_volumes: {},
    });
    const shown = JSDOM.fragment(renderToStaticMarkup(withQueryClient(client, <LegacyCoinScreen {...coin} chart={null} trade={null} />))).querySelector("[data-coin-chart-header]")!;
    client.clear();
    // It stands before the icons in a place of its own, so they stay at the row's end whether it comes or goes.
    const before = shown.querySelector("[data-coin-actions]")?.previousElementSibling;
    assert.equal(before?.className, "headerPromote");
    const link = before?.matches('[href="#promote"]') ? before : before?.querySelector('[href="#promote"]');
    return { promote: link ? (link.closest("[inert]") ? "held" : "shown") : null, dev: shown.querySelector(".addresses > .creator:last-child")?.textContent, age: shown.querySelector('[data-chip="age"]')?.textContent };
  };
  const offer = { price_mist: "25000000000", price_version: "test", hours: 24, spots: 4, taken: 1, free_at_ms: null };
  assert.deepEqual([header("pending").promote, header(offer).promote, header(null).promote], ["held", "shown", null]);
  assert.equal(header(offer, "missing").age, "Launch time not known\u2014", "a dash holds the place of an age nobody knows");
  assert.match(header(offer, "listed").age!, /^\d+d|^\d+mo|^\d+y|^00d/);
  // Only a first-launchpad coin names its dev, last in the row, so a late name moves nothing.
  const dev = header(offer, "listed", { callsign: "nova", avatarUrl: null }).dev;
  if (symbol === "OLDIE") assert.match(dev!, /^Dev @nova/, "the dev's Blast profile shows, whenever the wallet was linked");
  else assert.equal(dev, undefined);
});

for (const symbol of ["OLDIE", "SUI", "vaultBTC"]) test(`the listed coin ${symbol} sells its name, and a boost only where Home lists it`, () => {
  const coin = indexedPoolCoin(listedType(symbol))!;
  const client = createTestQueryClient();
  const sale = { price_mist: "100000000000", price_version: "test", days: 365 };
  client.setQueryData(["coin-promotion", coin.coinType], { ends_at_ms: null, offer: { price_mist: "25000000000", price_version: "test", hours: 24, spots: 4, taken: 1, free_at_ms: null } });
  const named = (name: string | null) => {
    client.setQueryData(["coin-name", coin.coinType], { sale, offer: null, name: name && { name, coin_key: coin.coinType, ends_at_ms: Date.now() + 86_400_000 } });
    return JSDOM.fragment(renderToStaticMarkup(withQueryClient(client, <LegacyCoinScreen {...coin} chart={null} trade={null} />)));
  };
  const card = named(null).querySelector("#promote")!;
  assert.ok(named(symbol.toLowerCase()).querySelector(`button[aria-label="${symbol.toLowerCase()}. Copy coin link"]`), "the header copies the bought name's link");
  client.clear();
  assert.match(card.textContent!, new RegExp(`/coin/${symbol.toLowerCase()} for one year.*Get a name 100`));
  assert.equal(card.textContent!.includes("Boost on Home"), !coin.major);
});

test("a listed coin without a pool sells its name, and an outside coin sells nothing", () => {
  const client = createTestQueryClient();
  const card = (coinType: string, symbol: string) => {
    client.setQueryData(["coin-name", coinType], { sale: { price_mist: "100000000000", price_version: "test", days: 365 }, offer: null, name: null });
    return JSDOM.fragment(renderToStaticMarkup(withQueryClient(client, <UntrackedCoinScreen coinType={coinType} name={symbol} symbol={symbol} trading={false} />))).querySelector("#promote");
  };
  for (const symbol of ["HARBOR", "USDC"]) assert.match(card(listedType(symbol), symbol)!.textContent!, new RegExp(`/coin/${symbol.toLowerCase()} for one year`));
  assert.equal(card(`0x${"9".repeat(64)}::harbor::HARBOR`, "HARBOR"), null);
  client.clear();
});

test("creator evidence reaches an older withdrawal and restarts only for a new payout", async () => {
  const actor = "first recipient";
  const event = { actor, kind: "creator_fees_claimed" as const, amounts: { meme: 0n, quote: 1n } };
  const cursors: (string | null)[] = [];
  const read = async (cursor: string | null) => {
    cursors.push(cursor);
    return cursor === "3" ? { checkpoint: 100, activity: [event], nextCursor: null }
      : { checkpoint: 100, activity: Array(100).fill({ ...event, actor: "new owner" }), nextCursor: String(Number(cursor) + 1) };
  };
  let evidence: Awaited<ReturnType<typeof checkWithdrawal>> | undefined;
  for (let i = 0; i < 5; i++) evidence = await checkWithdrawal(evidence, actor, "0:2", 100, read);
  assert.equal(evidence, true);
  assert.deepEqual(cursors, [null, "1", "2", "3"]);
  await checkWithdrawal({ cursor: "2", claimed: "0:2" }, actor, "0:3", 100, read);
  assert.equal(cursors.at(-1), null);
  await assert.rejects(checkWithdrawal(undefined, actor, "0:3", 101, read), /catching up/);
  assert.equal(signedWithdrawal({ ...event, amounts: { meme: 0n, quote: 0n } }, actor), false);
});

test("fresh graduation wins over a lagging curve lifecycle and source", () => {
  const graduated = coinScreenFixture();
  const lagging = coinScreenFixture("live");
  const doc = render({ ...graduated, curve: lagging.curve, source: lagging.source, conflict: { indexed: "live", fresh: "migrated" } });
  assert.ok(doc.querySelector('[aria-label="Market overview"]'));
  assert.equal(doc.querySelector("progress"), null);
  assert.match(doc.body.textContent!, /Graduated/);
  assert.match(doc.body.textContent!, /Live data is catching up/);
});

test("graduated reading order puts market stats between the chart and the trades tape", () => {
  const text = render(coinScreenFixture()).body.textContent!;
  assert.ok(text.indexOf("Chart fixture") < text.indexOf("FDV"));
  assert.ok(text.indexOf("FDV") < text.indexOf("Recent trades fixture"));
  assert.ok(text.indexOf("Recent trades fixture") < text.indexOf("A permanent coin"));
  assert.ok(text.indexOf("Recent trades fixture") < text.indexOf("Tokenomics"));
  assert.equal(text.split("Recent trades fixture").length - 1, 1);
  assert.doesNotMatch(text, /Top holders fixture/);
  assert.match(text, /Pool fees.*Pool trading fee/);
  assert.match(text, /Blast’s current share couldn’t be verified/);
  assert.match(text, /Pool fees after Blast’s share at launch/);
  assert.doesNotMatch(text, /Curve fees|Trade fee · Quote/);
});

test("coin fee splits show only funded shares, with exact percentages", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.coin.state === "available" && page.curve.state === "available");
  const observation = { cursor: "100:1:2:0", timestamp_ms: 1000 };
  const doc = render({
    ...page,
    coin: { ...page.coin, data: { ...page.coin.data, feePolicy: {
      curve: { ...observation, protocol_bps: "0" },
      lp: { ...observation, policy_id: `0x${"a".repeat(64)}`, source: "default", meme_bps: "0", quote_bps: "1",
        override_cursor: null, override_timestamp_ms: null },
    } } },
    curve: { ...page.curve, data: { ...page.curve.data, split: { routes: [
      { destination: { kind: "Owner" }, bps: 9900n },
      { destination: { kind: "HolderRewards" }, bps: 0n },
      { destination: { kind: "Burn" }, bps: 100n },
    ] } } },
  });
  const title = [...doc.querySelectorAll("h2")].find((heading) => heading.textContent === "Fee breakdown");
  assert.ok(title);
  const fees = title.parentElement!;
  const value = (label: string) => fees.querySelector(`[data-market-fact="${label}"] dd`)?.textContent;
  assert.equal(value("Curve fees"), "Creator 100%");
  assert.equal(value("Blast’s share of pool fees (SUI)"), "0.01%");
  assert.equal(value("Blast’s share of pool fees (FROGGY)"), undefined);
  assert.equal(value("Creator"), "99%");
  assert.equal(value("Holder rewards"), undefined);
  assert.equal(value("Buyback & burn"), "1%");
});

test("live fees separate the curve share from the projected pool share and its remainder", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.coin.state === "available" && page.curve.state === "available");
  const observation = { cursor: "100:1:2:0", timestamp_ms: 1000 };
  const doc = render({
    ...page,
    coin: { ...page.coin, data: { ...page.coin.data, feePolicy: {
      curve: { ...observation, protocol_bps: "5000" },
      lp: { ...observation, policy_id: `0x${"a".repeat(64)}`, source: "default", meme_bps: "1500", quote_bps: "1500",
        override_cursor: null, override_timestamp_ms: null },
    } } },
    curve: { ...page.curve, data: { ...page.curve.data, split: { routes: [
      { destination: { kind: "Owner" }, bps: 5000n },
      { destination: { kind: "HolderRewards" }, bps: 5000n },
    ] } } },
  });
  const fees = doc.querySelector('[data-kind="fees"]')!.textContent!;
  assert.match(fees, /Curve feesCreator 50% · Blast 50%/);
  assert.match(fees, /Projected pool fees after graduationBlast’s share of pool fees15%/);
  assert.match(fees, /Split of the remaining 85%Creator50%Holder rewards50%/);
  const chart = doc.querySelector('[aria-label="Price chart"]')!;
  assert.equal(chart.hasAttribute("data-coin-surface"), false);
  const supply = doc.querySelector('[data-kind="supply"]')!;
  assert.equal(supply.querySelectorAll("circle[pathLength]").length, 3 + page.curve.data.plan.recipients.length);
  assert.match(supply.textContent!, /Initial allocation[\d.]+%CurveBonding curve/, "the largest share, by its name, is in the ring");
});

test("venue facts remain visible when curve history cannot be read", () => {
  const page = coinScreenFixture();
  const doc = render({ ...page, curve: { state: "unavailable", reason: "down" } });
  assert.match(doc.body.textContent!, /Market cap00\.0K.*Price 00\.0K.*24h volume.*Chart fixture/);
  assert.match(doc.body.textContent!, /Graduated/);
  assert.equal(doc.querySelector('[aria-label="Launch history"]'), null);
});

test("venue economics retain their own units when both coin and curve reads fail", () => {
  const page = coinScreenFixture();
  const doc = render({ ...page, curve: { state: "unavailable", reason: "down" }, coin: { state: "unavailable", reason: "down" } });
  assert.match(doc.body.textContent!, /Market cap00\.0K.*Price 00\.0K.*24h volume.*Chart fixture.*FDV.*\$53\.9K/);
});

test("venue outage retains graduation and recovery without curve-price fallback or active trade controls", () => {
  const page = coinScreenFixture();
  const doc = render({ ...page, venue: { state: "unavailable", reason: "down" }, availability: { kind: "venue-unavailable", route: page.fresh.status === "read" ? page.fresh.route : assert.fail(), reason: "unreachable" } });
  const overview = doc.querySelector('[aria-label="Market overview"]')!;
  assert.match(doc.body.textContent!, /Market data is catching upReload/);
  assert.doesNotMatch(doc.body.textContent!, /Complete migration|closed at migration|Couldn’t load pool market data/);
  // An outage shows no figure, which since the row holds its shape means a dash and not a missing
  // cell: the labels stand, and not one of them carries a number the page could not read.
  assert.doesNotMatch(overview.textContent!, /pool price/);
  // An outage invents nothing, and the row still holds its shape. Every figure the outage denies is
  // a dash in a cell that keeps its place; Holders, which the page's own read answers, stands. FDV
  // and Liquidity are gone entirely, being figures this state can never produce rather than ones
  // that have not arrived. Pinned whole, so a figure cannot reappear here under another name.
  // The desktop header carries the day's volume and Holders beside the cap; the row keeps the rest.
  // The high stays empty without an indexed USD observation.
  assert.equal(doc.querySelector("[data-header-facts]")!.textContent, "24h volume\u2014No figureLiquidity\u2014No figureHolders212ATH\u2014No figureSupply\u2014No figure");
  assert.equal(desktopRow(overview), "Buyers\u2014No figureTop 10\u2014No figure");
  assert.match(doc.body.textContent!, /Graduated/);
  assert.equal(doc.querySelectorAll('[aria-label="Trade"] button:not([disabled])').length, 0);
});

test("a full market outage shows one recovery state and keeps the published launch logo", () => {
  const page = coinScreenFixture();
  const route = page.fresh.status === "read" ? page.fresh.route : assert.fail();
  const down = { state: "unavailable", reason: "unreachable" } as const;
  const doc = render({ ...page, curve: down, coin: down, venue: { state: "unavailable", reason: "no venue pool recorded" }, availability: { kind: "venue-unavailable", route, reason: "no venue pool recorded" } });
  assert.equal(doc.body.textContent!.split("Market data is catching up").length - 1, 1);
  assert.doesNotMatch(doc.body.textContent!, /Complete migration|Chart fixture|Recent trades fixture/);
  assert.ok(doc.querySelector('img[src="https://example.com/launch.webp"]'));
});

test("last-good data during a market outage keeps launch facts and only one delay notice", () => {
  const page = coinScreenFixture();
  const cached = coinScreenFixture("migration_ready");
  assert.ok(cached.curve.state === "available" && cached.coin.state === "available");
  const route = page.fresh.status === "read" ? page.fresh.route : assert.fail();
  const reason = "no venue pool recorded";
  const doc = render({
    ...page, curve: { ...cached.curve, state: "stale", reason: "not_ready" },
    coin: { ...cached.coin, state: "stale", reason: "not_ready" },
    conflict: { indexed: "migration_ready", fresh: "migrated" },
    venue: { state: "unavailable", reason },
    availability: { kind: "venue-unavailable", route, reason },
  });
  assert.match(doc.querySelector('[aria-label="Market overview"]')!.textContent!, /Holders/);
  assert.equal(doc.body.textContent!.split("Market data is catching up").length - 1, 1);
  assert.doesNotMatch(doc.body.textContent!, /Market data is reconnecting|Live data is catching up|Complete migration|Chart fixture|Recent trades fixture/);
});

/** The row's FDV while Home may still say it: its place, and no figure. */
function assertFdvWaits(doc: Document) {
  const label = [...doc.querySelectorAll('[aria-label="Market overview"] dt')].find(({ textContent }) => textContent?.startsWith("FDV"));
  const value = label?.parentElement?.querySelector("dd");
  assert.ok(value, "its place is there");
  assert.equal(value.querySelector('[aria-hidden="true"]')?.textContent, "00.0K", "a sample nobody reads out holds the width");
  assert.doesNotMatch(value.textContent!, /[$]|SUI/);
}

test("a missing price is omitted, and a missing FDV waits for Home", () => {
  const page = coinScreenFixture();
  assert.ok(page.venue?.state === "available");
  const pool = page.venue.data;
  const doc = render({ ...page, venue: { ...page.venue, data: { ...pool, fdvUsd: null, economics: { ...pool.economics, price: null, marketCap: null } } } });
  assert.doesNotMatch(doc.body.textContent!, /pool price[^a-z]*[\d.].*SUI/);
  assertFdvWaits(doc);
});

test("missing USD conversion leaves FDV waiting without relabeling quote amounts as dollars", () => {
  const page = coinScreenFixture();
  assert.ok(page.venue?.state === "available");
  assert.ok(page.curve.state === "available");
  // Without a dollar rate the cap has no value. The price still shows the quote coin.
  const client = createTestQueryClient();
  client.setQueryData(priceQuery({ kind: "coin", id: quotePriceType(page.curve.data.launch.quoteType), window: "1h" }).queryKey, { price_usd: null, price_as_of_ms: Date.now() } as never);
  const doc = new JSDOM(renderToStaticMarkup(withQueryClient(client, coinScreen({ ...page, venue: { ...page.venue, data: { ...page.venue.data, fdvUsd: null } } })))).window.document;
  client.clear();
  assertFdvWaits(doc);
  assert.equal(doc.querySelector("[data-cap-label]")?.textContent, "Market cap");
  assert.match(doc.querySelector("[data-cap-price]")?.textContent ?? "", /^Price /);
  assert.match(doc.body.textContent!, /Market cap—.*Price .*24h volume.*SUI.*Chart fixture/);
});

// This fails if FDV's place stays in the row, as a wait or a dash, once Home has answered without the figure or its read has failed.
test("FDV leaves the row once Home has no figure for it", () => {
  const page = coinScreenFixture();
  assert.ok(page.venue?.state === "available" && page.curve.state === "available");
  const coinType = page.curve.data.launch.coinType;
  const unpriced = { ...page, venue: { ...page.venue, data: { ...page.venue.data, fdvUsd: null } } };
  const query = coinsByIdsQuery([coinType], "24h", undefined, "row");
  const row = (client: ReturnType<typeof createTestQueryClient>) => {
    const labels = [...new JSDOM(renderToStaticMarkup(withQueryClient(client, coinScreen(unpriced)))).window.document.querySelectorAll('[aria-label="Market overview"] dt')].map(({ textContent }) => textContent);
    client.clear();
    return labels;
  };
  const answer = (coins: HomeCoin[], missing: string[]) => {
    const client = createTestQueryClient();
    client.setQueryData(query.queryKey, { coins, missing, clock_ms: 0, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 }, pool_volumes: {} });
    return row(client);
  };
  const failed = createTestQueryClient();
  failed.getQueryCache().build(failed, { queryKey: query.queryKey }).setState({ status: "error", error: new Error("down"), errorUpdateCount: 1, errorUpdatedAt: Date.now() });
  const waiting = row(createTestQueryClient());
  assert.ok(waiting.some(label => label?.startsWith("FDV")), waiting.join());
  const without = { unpriced: answer([{ ...fixtureMarket(), presale_id: null, coin_type: coinType, fdv_usd: null }], []), missing: answer([], [coinType]), failed: row(failed) };
  for (const [what, labels] of Object.entries(without)) assert.ok(labels.length > 0 && !labels.some(label => label?.startsWith("FDV")), `${what}: ${labels.join()}`);
});

test("stale venue data says it is reconnecting without losing the graduated view", () => {
  const page = coinScreenFixture();
  assert.ok(page.venue?.state === "available");
  const doc = render({ ...page, venue: { ...page.venue, state: "stale", reason: "lagging" } });
  assert.match(doc.body.textContent!, /Market data is reconnecting/);
  assert.ok(doc.querySelector('[aria-label="Market overview"]'));
});

test("the coin header and its fallback each have one follow icon, and none for a test launch", () => {
  for (const state of ["live", "migrated"] as const) {
    const page = coinScreenFixture(state);
    const { curve } = page;
    assert.ok(curve.state === "available");
    const { data } = curve;
    const testPages = TEST_SUI_COIN_TYPES.map((quoteType): CoinPage => ({ ...page, curve: { ...curve, data: { ...data, launch: { ...data.launch, quoteType } } } }));
    for (const charted of [true, false]) for (const [source, icons] of [[page, 1], ...testPages.map((one) => [one, 0] as const)] as const) {
      const doc = JSDOM.fragment(renderToStaticMarkup(coinScreen(source, false, charted)));
      assert.equal(doc.querySelectorAll('button[aria-label^="Follow $"]').length, icons);
    }
  }
});

test("test quote amounts use the same TSUI display alias after graduation", () => {
  const page = coinScreenFixture();
  assert.ok(page.curve.state === "available");
  const curve = page.curve.data;
  const doc = render({ ...page, curve: { ...page.curve, data: { ...curve, launch: { ...curve.launch, quoteType: CREATE_TEST_SUI_QUOTE_TYPE } } } });
  const overview = doc.querySelector('[aria-label="Market overview"]')!;
  assert.match(doc.body.textContent!, /Market cap00\.0K.*Price.*24h volume.*TSUI.*Chart fixture/);
  assert.match(overview.textContent!, /FDV\$53\.9K/);
});

test("bonding keeps progress while migration-ready shows target reached and keeps curve trading closed", () => {
  const bonding = render(coinScreenFixture("live"));
  // The bar is a `role="progressbar"` span drawing an SVG rect, not a `<progress>`: the fill takes
  // the coin's tier colour, which a `progress` element's bar cannot be given per instance.
  const bar = bonding.querySelector('[role="progressbar"][aria-label="Bonding progress"]');
  assert.ok(bar, "a coin on its curve draws the bar");
  assert.equal(bar.getAttribute("aria-valuemax"), "100");
  assert.ok(bar.querySelector("rect"), "and the rect is in the server's HTML, already at its length");
  assert.doesNotMatch(bonding.body.textContent!, /to graduate/);
  const pending = render(coinScreenFixture("migration_ready"));
  assert.match(pending.body.textContent!, /Graduation target reachedMigration pending/);
  assert.equal(pending.querySelector('[role="progressbar"]'), null);
  assert.equal(pending.querySelectorAll('[aria-label="Trade"] button:not([disabled])').length, 0);
});

// This fails if a graduated page's read shows its current pool's own tape instead of Home's 24h volume for the coin.
test("a graduated page's 24h volume is Home's figure for the coin, and an unpriced sum shows no figure", () => {
  const page = coinScreenFixture("migrated");
  assert.ok(page.curve.state === "available");
  const coinType = page.curve.data.launch.coinType;
  const client = createTestQueryClient();
  const coin: HomeCoin = { ...fixtureMarket(), presale_id: null, coin_type: coinType, dex_volume: { usd: "52340.5", usd_complete: false, venues: { cetus: { usd: null, usd_complete: false }, bluefin: { usd: "52340.5", usd_complete: true } } } };
  const seed = (each: HomeCoin) => client.setQueryData(
    coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey,
    { coins: [each], missing: [], clock_ms: 0, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 }, pool_volumes: {} },
  );
  // A charted desktop page carries the day's volume in its header, beside the cap.
  const overview = () => new JSDOM(renderToStaticMarkup(withQueryClient(client, coinScreen(page)))).window.document
    .querySelector("[data-header-facts]")!.textContent!;
  seed(coin);
  assert.equal(marketVolume(coin).text, "$52.3K");
  assert.ok(overview().includes(`24h volume${marketVolume(coin).text}`), overview());
  // An unpriced sum is a dash in a cell that keeps its place, never a cell that goes: dropping it
  // and putting it back when a late read lands is what moved the chart under this row.
  seed({ ...coin, dex_volume: { ...coin.dex_volume!, usd: null } });
  assert.ok(overview().includes("24h volume\u2014No figure"), overview());
});

// This fails if a graduated page whose pool read failed calls the holders unknown before Home has answered.
test("without its pool's read, a graduated page's holders wait for Home and end as a dash", () => {
  const page = coinScreenFixture("migrated");
  assert.ok(page.curve.state === "available" && page.coin.state === "available");
  const coinType = page.curve.data.launch.coinType;
  const coin = page.coin.data;
  const outage = { ...page, venue: null, coin: { ...page.coin, data: { ...coin, stats: { ...coin.stats, holders: null } } } };
  const client = createTestQueryClient();
  const holders = () => [...new JSDOM(renderToStaticMarkup(withQueryClient(client, coinScreen(outage)))).window.document
    .querySelectorAll("[data-header-facts] dt")].find((label) => label.textContent === "Holders")?.parentElement?.textContent;
  assert.equal(holders(), "Holders00.0K");
  client.setQueryData(coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey,
    { coins: [], missing: [coinType], clock_ms: 0, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 }, pool_volumes: {} });
  assert.equal(holders(), "Holders\u2014No figure");
});

// This fails if a live curve's page has no 24h volume on first load while Home shows one, or shows an unknown sum as 0.
// Home sends a filling curve no `dex_volume`, so the figure is its tracked trades (`activity`).
test("a bonding page's 24h volume is Home's figure for the coin on first load, and an unpriced sum shows no figure", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available");
  const coinType = page.curve.data.launch.coinType;
  const client = createTestQueryClient();
  const market = fixtureMarket();
  const trade = { quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "1000000000", usd: "428", usd_complete: true };
  const coin: HomeCoin = { ...market, presale_id: null, coin_type: coinType, activity: { ...market.activity, bought: [trade] } };
  const seed = (each: HomeCoin) => client.setQueryData(
    coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey,
    { coins: [each], missing: [], clock_ms: 1000, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 1000, lag_ms: 0 }, pool_volumes: {} },
  );
  // A charted desktop page carries the day's volume in its header, beside the cap.
  const progress = () => new JSDOM(renderToStaticMarkup(withQueryClient(client, coinScreen(page)))).window.document
    .querySelector("[data-header-facts]")!;
  const volume = () => [...progress().querySelectorAll("dt")].find((label) => label.textContent === "24h volume")?.parentElement;
  assert.equal(volume()?.dataset.timingState, "pending");
  seed(coin);
  assert.equal(marketVolume(coin).text, "$428");
  assert.equal(volume()?.textContent, "24h volume$428");
  assert.equal(volume()?.dataset.timingState, "settled");
  assert.equal(volume()?.dataset.timingAsOf, "1000");
  seed({ ...coin, activity: { ...coin.activity, bought: [{ ...trade, usd: null }] } });
  assert.equal(volume()?.textContent, "24h volume\u2014No figure");
});


test("active curve puts activity before tokenomics and opens on Trades before Top traders and Holders", () => {
  const doc = render(coinScreenFixture("live"));
  const words = doc.body.textContent!;
  assert.ok(words.indexOf("Chart fixture") < words.indexOf("Recent trades fixture"));
  assert.ok(words.indexOf("Recent trades fixture") < words.indexOf("Tokenomics"));
  const card = doc.querySelector('section[aria-label="Trading activity"]')!;
  assert.equal(doc.querySelectorAll('[role="tablist"][aria-label="Trading activity"]').length, 1);
  assert.deepEqual([...card.querySelectorAll('[role="tab"]')].map((tab) => tab.getAttribute("aria-label")), ["Trades", "Top traders", "Holders, 184", "Theses", "Vestings", "Dev", "You"]);
  assert.equal(card.querySelector('[role="tab"][aria-selected="true"]')?.textContent, "Trades");
  // One panel on show, the rest still in the document at the same reserved height, so switching
  // tabs moves nothing under the card.
  const panels = [...card.querySelectorAll('[role="tabpanel"]')];
  assert.equal(panels.length, 7);
  for (const panel of panels) {
    const tab = doc.getElementById(panel.getAttribute("aria-labelledby")!);
    assert.equal(tab?.getAttribute("aria-controls"), panel.id);
  }
  const shown = panels.filter((panel) => !panel.hasAttribute("hidden"));
  assert.deepEqual(shown.map((panel) => panel.textContent), ["Recent trades fixture"]);
  assert.deepEqual(panels.map(panel => panel.getAttribute("data-activity-panel")), ["trades", "top", "holders", "posts", "vestings", "dev", "you"]);
});

test("bonding progress labels both amounts with the listed ticker", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available" && page.coin.state === "available");
  const curve = page.curve.data;
  const economics = curve.launch.economics;
  // Its name on chain is TETHERED.
  const quoteType = listedType("suiTETHER");
  const inputs = { ...economics.inputs, quoteDecimals: 6n, quoteReserve: 4_688_518_706_588n, graduationTarget: 20_000_000_000_000n };
  const doc = render({ ...page,
    coin: { ...page.coin, data: { ...page.coin.data, quoteDecimals: 6 } },
    curve: { ...page.curve, data: { ...curve, launch: { ...curve.launch, quoteType, economics: { ...economics, inputs } } } },
  });
  doc.querySelectorAll('[aria-hidden="true"]').forEach((mark) => mark.remove());
  // From 10,000 up the line reads short, rounded down: never more left than there is.
  assert.match(doc.body.textContent!, /15\.31MsuiTETHER leftof 20MsuiTETHER/);
  assert.doesNotMatch(doc.body.textContent!, /TETHERED/);
});

test("known TSUI decimals fill missing indexed fields and unknown quote amounts stay hidden", () => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available" && page.coin.state === "available");
  const curve = page.curve.data;
  const economics = curve.launch.economics;
  const coin = page.coin;
  const section = page.curve;
  const missingScale = (quoteType: string) => render({ ...page,
    coin: { ...coin, data: { ...coin.data, quoteDecimals: null } },
    curve: { ...section, data: { ...curve, launch: { ...curve.launch, quoteType, economics: {
      ...economics, inputs: { ...economics.inputs, quoteDecimals: null, quoteReserve: 0n, graduationTarget: 8_000_000_000_000n },
    } } } },
  });
  const known = missingScale(CREATE_TEST_SUI_QUOTE_TYPE);
  known.querySelectorAll('[aria-hidden="true"]').forEach((mark) => mark.remove());
  const text = known.body.textContent!;
  // The board leads on how far the curve has filled and says what is left against it, so a coin
  // with nothing paid in reads "8,000 left of 8,000", both at the quote's own scale.
  assert.match(text, /8,000TSUI leftof 8,000TSUI/);
  assert.match(text, /Graduates toBluefin/);
  assert.doesNotMatch(text, /8000000000000/);
  const unknown = missingScale("0x123::test_sui::TEST_SUI").body.textContent!;
  assert.match(unknown, /Graduation target—/);
  assert.doesNotMatch(unknown, /8000000000000/);
});

test("verified coins get an accessible badge beside the ticker without extra text", () => {
  const page = coinScreenFixture();
  const verified = render(page, true).querySelector("header")!;
  const unverified = render(page).querySelector("header")!;
  const mark = verified.querySelector('h1 [role="img"][aria-label="Verified"]');
  assert.ok(mark);
  // Its words show in the styled hover tip, not the browser's title.
  assert.ok(mark.hasAttribute("data-base-ui-tooltip-trigger"));
  assert.equal(mark.querySelector("title"), null);
  assert.equal(verified.querySelector("h1")?.textContent?.match(/\$FROGGY/g)?.length, 1);
  assert.equal(unverified.querySelector('[aria-label="Verified"]'), null);
  mark.remove();
  assert.equal(verified.textContent, unverified.textContent);
});


test("a coin missing from Home uses coin-wide volume, and a chartless page retains its venue", () => {
  const page = coinScreenFixture("migrated");
  assert.ok(page.coin.state === "available" && page.venue?.state === "available");
  const coin = page.coin.data;
  const pool = page.venue.data;
  const differentTotals = { ...page,
    coin: { ...page.coin, data: { ...coin, stats: { ...coin.stats, day: { ...coin.stats.day, volumeUsd: "1000" } } } },
    venue: { ...page.venue, data: { ...pool, stats: { ...pool.stats, day: { ...pool.stats.day, volumeUsd: "9" } } } },
  };
  const client = createTestQueryClient();
  client.setQueryData(coinsByIdsQuery([coin.coinType], "24h", undefined, "row").queryKey,
    { coins: [], missing: [coin.coinType], clock_ms: 0, window: "24h", as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 }, pool_volumes: {} });
  try {
    const doc = new JSDOM(renderToStaticMarkup(withQueryClient(client, coinScreen(differentTotals, false, false)))).window.document;
    const overview = doc.querySelector('[aria-label="Market overview"]')!;
    assert.match(overview.textContent!, /24h volume\$1K24h volume: \$1K \(trades with a price\)/);
    const quiet = { ...differentTotals, coin: { ...page.coin, data: { ...coin, stats: { ...coin.stats, day: { ...coin.stats.day, volumeUsd: "0", buys: 0, sells: 0, trades: 0 } } } } };
    assert.match(renderToStaticMarkup(withQueryClient(client, coinScreen(quiet, false, false))).replace(/<[^>]+>/g, ""), /24h volume\$0(?!.{0,40}subtotal)/, "a day without a trade is whole");
    // Reviewed at 51ab8b09c: $0.42 was a dash, and $1.99 was $1.
    for (const [volumeUsd, text] of [["0.42", "$0.42"], ["1.99", "$1.99"], ["0", "\u2014"]] as const) {
      const small = { ...differentTotals, coin: { ...page.coin, data: { ...coin, stats: { ...coin.stats, day: { ...coin.stats.day, volumeUsd } } } } };
      assert.ok(renderToStaticMarkup(withQueryClient(client, coinScreen(small, false, false))).replace(/<[^>]+>/g, "").includes(`24h volume${text}`), volumeUsd);
    }
    // The venue left the facts row with the board's five; a page with no chart still names it, in the
    // identity block that every lifecycle draws, so the trader is never shown a pool without its venue.
    assert.match(doc.body.textContent!, /Bluefin/);
    assert.doesNotMatch(overview.textContent!, /DEX/);
    assert.equal(doc.querySelector("[data-coin-chart-header]"), null);
  } finally { client.clear(); }
});


/** The tape's panels, in the order they are drawn, with which one is showing. */
function panels(doc: Document) {
  return [...doc.querySelectorAll('[aria-label="Trading activity"] [role="tabpanel"]')].map((panel) => ({
    shown: !panel.hasAttribute("hidden"),
    reserved: panel.hasAttribute("data-reserve"),
    text: panel.textContent,
  }));
}

test("only Trades mounts on a fresh coin visit", () => {
  const drawn = panels(render(coinScreenFixture()));
  assert.match(drawn[0]!.text!, /Recent trades fixture/);
  assert.deepEqual(drawn.slice(1).map(panel => panel.text), ["", "", "", "", "", ""]);
});

test("activity panels are focusable and have no fixed row reserve", () => {
  const doc = render(coinScreenFixture());
  for (const panel of panels(doc)) assert.equal(panel.reserved, false);
  assert.equal(doc.querySelectorAll('[data-activity-panel][tabindex="0"]').length, 7);
});

/*
 * `?activity=<position>` puts one trade at the top of the Trades list and scrolls it into view. It
 * used to do both inside a hidden panel, so the link landed on Holders and the trade it named was
 * nowhere on screen. A permalink opens where the thing it names is.
 */
test("a trade permalink opens Trades without starting holder name lookups", () => {
  const linked = panels(new JSDOM(renderToStaticMarkup(coinScreen(coinScreenFixture(), false, true, undefined, true))).window.document);
  assert.equal(linked[0]!.shown, true);
  assert.match(linked[0]!.text!, /Recent trades fixture/);
  assert.equal(linked[2]!.shown, false);
  assert.equal(linked[2]!.text, "");
});

test("details offer supply, lifecycle, fees and metadata on both sides of graduation", () => {
  for (const graduated of [false, true]) {
    const doc = render(graduated ? coinScreenFixture() : coinScreenFixture("live"));
    if (graduated) assert.ok(doc.querySelector('section[aria-label="Launch history"]'));
    const tabs = doc.querySelectorAll('[role="tablist"][aria-label="Coin details"] [role="tab"]');
    assert.deepEqual(Array.from(tabs, tab => tab.textContent), graduated ? ["Supply", "Fees"] : ["Supply", "Curve", "Fees"]);
    for (const tab of tabs) {
      const panel = doc.getElementById(tab.getAttribute("aria-controls")!);
      assert.equal(panel?.getAttribute("aria-labelledby"), tab.id);
      assert.equal(panel?.hidden, tab.getAttribute("aria-selected") !== "true");
    }
    assert.doesNotMatch(doc.body.textContent!, /Locked forever/);
  }
});
