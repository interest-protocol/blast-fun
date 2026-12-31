import assert from "node:assert/strict";
import test from "node:test";

import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { listedType } from "../../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { listedCoins, listedMarketBatches, type DatedMarket } from "../../search/search-model.ts";
import type { PostView } from "../../post/post-model.ts";
import type { HomeCoinView } from "../home-coin-view.ts";
import {
  coinMatches,
  coinSearchQuery,
  listedCoinRow,
  homeCoinMatches,
  homeCoinRow,
  hotCoinCards,
  livePicks,
  pickedListing,
  panelGroups,
  panelRowIds,
  personRow,
  PICKS_KEY,
  postMatches,
  postRow,
  readPicks,
  rememberPick,
  searchTerm,
  showsHot,
  standingCoins,
  topicKey,
} from "./search-panel-model.ts";
import { shownHotCoins } from "#web/components/blast-ui/blocks/home/search/shown-hot-coins.ts";

function coin(symbol: string, name: string, over: Partial<HomeCoinView> = {}): HomeCoinView {
  return {
    key: symbol, href: `/coin/${symbol}`, symbol, name, address: `0x${symbol.toLowerCase().padEnd(8, "0")}::c::C`, logo: null, kind: "bonding",
    progress: 40, priceUsd: "0.001", marketCap: "$52.1K", holders: null, change: { text: "+8.1%", dir: "up", bps: 810 }, age: "2m", young: false, links: {}, hot: false, verified: false,
    changePeriod: "24 hours", changeMissing: "no-baseline",
    ...over,
  };
}

const SNOW = coin("SNOW", "Snowball");
const STONE = coin("STONE", "Stone Cut");
const MOON = coin("MOON", "Paper Moon", { marketCap: null, change: null });

function store(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), map };
}

function post(entryId: string, name: string, chip: "buy" | "call", symbol: string, occurredAtMs: number): PostView {
  return {
    entryId, postId: entryId, occurredAtMs,
    lead: { kind: "account", callsign: name.toLowerCase(), name, avatarUrl: null, path: `/@${name.toLowerCase()}` },
    header: { kind: "account", name, callsign: name.toLowerCase(), verified: false, path: `/@${name.toLowerCase()}`, own: false },
    body: { kind: "action", chip, amount: chip === "buy" ? "12M" : null, presale: { symbol, name: `${symbol} coin` } as never, tail: null },
    why: null,
  } as unknown as PostView;
}

test("searchTerm trims, lowers and drops a leading $ or @", () => {
  assert.equal(searchTerm("  $SNOW "), "snow");
  assert.equal(searchTerm("@Kai"), "kai");
  assert.equal(searchTerm(""), "");
});

test("Home coins match ticker or name, ticker prefix first, once each", () => {
  assert.deepEqual(homeCoinMatches([MOON, STONE, SNOW, SNOW], "s").map((c) => c.symbol), ["STONE", "SNOW"]);
  assert.deepEqual(homeCoinMatches([MOON, STONE], "moon").map((c) => c.symbol), ["MOON"]);
  assert.deepEqual(homeCoinMatches([SNOW, MOON], "").map((c) => c.symbol), ["SNOW", "MOON"]);
  assert.deepEqual(homeCoinMatches([SNOW, MOON], "0xsnow").map((c) => c.symbol), ["SNOW"], "a typed coin type prefix");
});

test("Home's coins and the found ones make one list: the service's order, Home's live row, each coin once", () => {
  const found = (symbol: string, n: number, more: object = {}) => ({ coin_type: `0x${String(n).padStart(64, "0")}::coin::COIN`, launch_id: `0x${String(n).padStart(64, "0")}`, name: symbol, symbol, decimals: 9, presale_id: null, icon_url: null, usd_price: null, ...more });
  const [traded, copy, checked] = [found("BCAT", 1), found("BCAT", 2), found("WARCAT", 3, { verified_team: true })];
  const home = coin("BCAT", "Cat on Home", { address: copy.coin_type });
  const homeOnly = coin("CATNIP", "Catnip");
  const nameOf = (match: ReturnType<typeof coinMatches>[number]) => ("home" in match ? match.home : match.found).name;
  const noPage = { ...found("NOCAT", 4), launch_id: undefined };
  const matches = coinMatches([homeOnly, home, SNOW], listedCoins("cat", [traded, copy, noPage, checked], 20), "cat");
  assert.deepEqual(matches.map(nameOf), ["WARCAT", "BCAT", "Cat on Home", "Catnip"]);
  assert.deepEqual(matches.map((match) => "home" in match), [false, false, true, true]);
  assert.deepEqual(coinMatches([homeOnly, home, SNOW], [], "cat").map(nameOf), ["Catnip", "Cat on Home"], "Home's own matches show before the answer");
});

const named = (...symbols: string[]) => symbols.map((symbol) => ({ home: coin(symbol, symbol) }));
const symbolsOf = (rows: ReturnType<typeof standingCoins>) => rows.map((row) => ("home" in row ? row.home : row.found).symbol);

test("coins on screen stay where they stand; the best others come below, twice the page at most", () => {
  assert.deepEqual(symbolsOf(standingCoins([], named("A", "B", "C"), 2, "zap")), ["A", "B"]);
  assert.deepEqual(symbolsOf(standingCoins(named("A", "B"), named("C", "B", "D", "A"), 2, "zap")), ["A", "B", "C"], "D is not among the best two");
  const [live] = standingCoins(named("A"), [{ home: coin("A", "A", { marketCap: "$60K" }) }], 2, "zap");
  assert.equal(live && "home" in live && live.home.marketCap, "$60K", "a row in its place still shows the newest figures");
});

test("with twice the page on screen, a new best coin takes the place of the last one that is not among the best", () => {
  assert.deepEqual(symbolsOf(standingCoins(named("A", "B", "C", "D"), named("E", "F"), 2, "zap")), ["A", "B", "E", "F"]);
  assert.deepEqual(symbolsOf(standingCoins(named("A", "B", "C", "D"), named("D", "E"), 2, "zap")), ["A", "B", "E", "D"], "D is one of the best, and does not move up to where C stood");
  assert.deepEqual(symbolsOf(standingCoins(named("A", "B", "C", "D"), named("A", "E"), 2, "zap")), ["A", "B", "C", "E"], "only one leaves for one that comes");
});

test("a real coin with the typed ticker takes the place of a copy above it; no other row moves", () => {
  const zap = (address: string, more: Partial<HomeCoinView> = {}) => ({ home: coin("ZAP", address, { address, ...more }) });
  const [copy, second, real] = [zap("0xc1"), zap("0xc2"), zap("0xaa", { verified: true })];
  const [other] = named("ZAPPER");
  const names = (standing: Parameters<typeof standingCoins>[0], ranked: typeof standing, term = "zap") =>
    standingCoins(standing, ranked, 4, term).map((row) => ("home" in row ? row.home : row.found).name);
  assert.deepEqual(names([copy, other!, second], [real, copy, second, other!]), ["0xaa", "ZAPPER", "0xc1", "0xc2"]);
  assert.deepEqual(names([copy], [copy, second]), ["0xc1", "0xc2"], "one unchecked coin never passes another");
  assert.deepEqual(names([copy], [real, copy], "za"), ["0xc1", "0xaa"], "only the whole ticker is asked for by name");
});

test("a coin that leaves Home while its row is on screen keeps the row, its page, check and quantum mark", () => {
  const gone = coin("SNOW", "Snowball", { verified: true, postQuantum: "proof" });
  const [row] = standingCoins([{ home: gone }], [], 4, "snow");
  assert.ok(row && "found" in row);
  assert.equal(row.href, gone.href);
  const drawn = listedCoinRow(row.found, row.href);
  assert.deepEqual([drawn.key, drawn.name, drawn.sub, drawn.verified, drawn.postQuantum], [homeCoinRow(gone).key, "Snowball", "SNOW", true, "proof"]);
  assert.equal(drawn.figures, undefined, "its last figures are not kept as if they were live");
});

test("a coin on Home keeps the check the search service gave it", () => {
  const joey = { coin_type: `0x${"1".padStart(64, "0")}::coin::COIN`, launch_id: `0x${"1".padStart(64, "0")}`, name: "Joey", symbol: "JOEY", decimals: 9, presale_id: null, icon_url: null, usd_price: null, verified_team: true };
  const jo = { ...joey, coin_type: `0x${"2".padStart(64, "0")}::coin::COIN`, launch_id: `0x${"2".padStart(64, "0")}`, name: "Joker", symbol: "JOKER", verified_team: false };
  const rows = coinMatches([coin("JOEY", "Joey", { address: joey.coin_type })], listedCoins("jo", [jo, joey], 20), "jo");
  assert.deepEqual(rows.map((row) => "home" in row ? [row.home.symbol, row.home.verified] : [row.found.symbol]), [["JOEY", true], ["JOKER"]]);
});

test("a coin only Home has wears the check our catalog gives its team", () => {
  const listed = coreCoin(listedType("OLDIE"))!;
  const [row] = coinMatches([coin(listed.symbol, listed.name, { address: listed.coinType })], [], "old");
  assert.equal(row && "home" in row && row.home.verified, true);
});

test("a whole coin type finds that coin alone, in its own letter case", () => {
  const type = `0x${"3".padStart(64, "0")}::coin::COIN`;
  const longer = coin("COINZ", "Coinz", { address: `${type}Z`, verified: true });
  const asked = coin("COIN", "Coin", { address: type });
  assert.deepEqual(coinMatches([longer, asked], [], type).map((row) => "home" in row && row.home.symbol), ["COIN"]);
  assert.deepEqual(coinMatches([longer], [], type, false), [], "a coin that only starts with it waits for the answer");
  const sui = coinSearchQuery("0x2::sui::SU");
  assert.deepEqual(coinMatches([], listedCoins(sui, [], 20), sui, false), [], "a catalog coin waits too");
  assert.equal(coinMatches([], listedCoins(sui, [], 20), sui).length, 1);
});

test("an address with letters missing at the end still finds the coin", () => {
  const vault = listedType("vaultBTC");
  const onHome = coin("vaultBTC", "Vault BTC", { address: vault });
  const symbols = (typed: string, home: HomeCoinView[]) => {
    const asked = coinSearchQuery(typed);
    return coinMatches(home, listedCoins(asked, [], 20), asked).map((row) => ("home" in row ? row.home : row.found).symbol);
  };
  for (const typed of [vault, vault.slice(0, -1), vault.slice(0, -5), vault.slice(0, 66), vault.slice(0, 30), "0xfeed0bb"]) {
    assert.deepEqual(symbols(typed, [onHome, SNOW]), ["vaultBTC"], typed);
    assert.deepEqual(symbols(typed, [SNOW]), ["vaultBTC"], `${typed}, not on Home`);
  }
  assert.deepEqual(symbols(vault.replace("feed0", "feed1"), [onHome, SNOW]), [], "a wrong letter names no coin");
  assert.deepEqual(symbols(`0x${"0".repeat(55)}${vault.slice(2, 10)}`, [SNOW]), [], "typed zeros are part of the address");
});

test("a checked team's mark comes from Home, the search service or our coin list, never from a saved pick", () => {
  assert.equal(homeCoinRow({ ...SNOW, verified: true }).verified, true);
  assert.equal(homeCoinRow(SNOW).verified, false);
  const listed = { key: "joey", coinType: "joey", symbol: "JOEY", name: "Joey", price: null, iconUrl: null, presaleId: null, changePct: null };
  assert.equal(listedCoinRow({ ...listed, verifiedTeam: true }, "/coin/joey").verified, true);
  assert.equal(listedCoinRow(listed, "/coin/joey").verified, false);
  assert.equal(listedCoinRow({ ...listed, coinType: listedType("OLDIE") }, "/coin/oldie").verified, true);
  assert.equal(livePicks([homeCoinRow({ ...SNOW, verified: true })], [], () => undefined)[0]!.verified, false);
});

test("a quantum mark set by the server shows on Home's rows and on found ones", () => {
  const postQuantum = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";
  assert.equal(homeCoinRow({ ...SNOW, postQuantum }).postQuantum, postQuantum);
  assert.equal(homeCoinRow(SNOW).postQuantum, undefined);
  const listed = { key: "joey", coinType: "joey", symbol: "JOEY", name: "Joey", price: null, iconUrl: null, presaleId: null, changePct: null };
  assert.equal(listedCoinRow({ ...listed, postQuantum }, "/coin/joey").postQuantum, postQuantum);
  // Only the search service knows the mark yet: Home's live row takes it.
  const [row] = coinMatches([SNOW], [{ ...listed, name: "Snowball", symbol: "SNOW", coinType: SNOW.address, usdPrice: null, postQuantum }], "snow");
  assert.equal(row && "home" in row && row.home.postQuantum, postQuantum);
});

test("a coin row carries its live market cap and move; without figures it has no right column", () => {
  const row = homeCoinRow(SNOW);
  assert.equal(row.key, `c:${SNOW.address}`);
  assert.equal(row.label, "Snowball, SNOW, market cap $52.1K, +8.1% over 24 hours");
  assert.deepEqual(row.figures, { value: "$52.1K", change: { text: "+8.1%", dir: "up", bps: 810 } });
  assert.equal(homeCoinRow(MOON).figures, undefined);
});

test("a person row names them and links their profile", () => {
  const row = personRow({ callsign: "kai", display_name: "Kai", avatar_url: null });
  assert.equal(row.href, "/@kai");
  assert.equal(row.sub, "@kai");
  assert.equal(personRow({ callsign: "juno", display_name: null, avatar_url: null }).name, "juno");
});

const thesis = (why: string, ...args: Parameters<typeof post>) => ({ ...post(...args), why });

test("a thesis row says who, what, why and when, and links the post", () => {
  const row = postRow(thesis("The maker never sold", "e1", "Stonecutter", "buy", "STONE", 1_000), 1_000 + 120_000);
  assert.equal(row.name, "Stonecutter");
  assert.equal(row.sub, "Bought 12M $STONE");
  assert.equal(row.text, "The maker never sold");
  assert.equal(row.label, "Thesis by Stonecutter, Bought 12M $STONE: The maker never sold, 2m");
  assert.equal(row.ago, "2m");
  assert.match(row.href, /^\/p\//);
  const posts = [thesis("The maker never sold", "e1", "Stonecutter", "buy", "STONE", 0), thesis("Next leg", "e2", "Kai", "call", "AUG", 0), post("e3", "Stonecutter", "buy", "AUG", 0), thesis(" ", "e4", "Kai", "buy", "AUG", 0)];
  assert.deepEqual(postMatches(posts, "aug").map((p) => p.entryId), ["e2"]);
  assert.deepEqual(postMatches(posts, "stonecut").map((p) => p.entryId), ["e1"]);
  assert.deepEqual(postMatches(posts, "never sold").map((p) => p.entryId), ["e1"]);
  assert.deepEqual(postMatches(posts, "").map((p) => p.entryId), ["e1", "e2"], "a trade with no words is not a thesis");
});

const rows = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => ({ ...homeCoinRow(SNOW), key: `${prefix}:${i}` }));

test("groups: nothing typed shows Recent, People, Theses and never Home's coins; a term drops Recent and names Coins", () => {
  const input = { recents: rows(5, "c"), coins: rows(4, "c"), people: rows(9, "p"), posts: rows(9, "q"), answered: true };
  const idle = panelGroups({ raw: "", topic: "all", ...input });
  assert.deepEqual(idle.map((g) => [g.title, g.rows.length]), [["Recent", 3], ["People", 3], ["Theses", 3]]);
  const typed = panelGroups({ raw: "s", topic: "all", ...input });
  assert.deepEqual(typed.map((g) => [g.title, g.rows.length]), [["Coins", 4], ["People", 3], ["Theses", 3]]);
  const coinsOnly = panelGroups({ raw: "s", topic: "coins", ...input });
  assert.deepEqual(coinsOnly.map((g) => [g.title, g.rows.length]), [["Coins", 4]]);
  const people = panelGroups({ raw: "", topic: "people", ...input, recents: [homeCoinRow(SNOW)] });
  assert.deepEqual(people.map((g) => [g.title, g.rows.length]), [["People", 8]], "Recent holds coins only");
  assert.deepEqual(panelGroups({ raw: "zzzz", topic: "all", recents: [], coins: [], people: [], posts: [], answered: true }), [], "nothing matched");
  assert.equal(panelRowIds(idle).length, 9);
});

test("a row's id holds its group, so a late group shifts the index but not the lit result", () => {
  const input = { recents: [], coins: rows(2, "c"), people: rows(2, "p"), posts: rows(2, "q"), answered: true };
  const early = panelRowIds(panelGroups({ raw: "s", topic: "all", ...input, coins: [] }));
  const late = panelRowIds(panelGroups({ raw: "s", topic: "all", ...input }));
  const lit = early[1]!;
  assert.equal(early.indexOf(lit), 1);
  assert.equal(late.indexOf(lit), 3, "the coins arrived above it; the same person stays lit");
  const both = panelRowIds([{ id: "recent", title: "Recent", rows: rows(1, "c") }, { id: "coins", title: "Trending", rows: rows(1, "c") }]);
  assert.equal(new Set(both).size, 2, "a coin under Recent and Trending is two rows");
  const hot = hotCoinCards([SNOW]);
  assert.deepEqual(panelRowIds(panelGroups({ raw: "", topic: "all", ...input, recents: rows(1, "r") }), hot).map((key) => key.split("/")[0]), ["recent", "hot", "people", "people", "posts", "posts"], "Recent stands over Hot");
});

test("In All, people and theses wait for the answer, typed or not; under their own tab they have nothing above them", () => {
  const input = { recents: rows(1, "c"), coins: rows(1, "c"), people: rows(1, "p"), posts: rows(1, "q"), answered: false };
  const titles = (raw: string, topic: Parameters<typeof panelGroups>[0]["topic"]) => panelGroups({ raw, topic, ...input }).map((group) => group.title);
  assert.deepEqual(titles("s", "all"), ["Coins"]);
  assert.deepEqual(titles("", "all"), ["Recent"]);
  assert.deepEqual(titles("s", "people"), ["People"]);
  assert.deepEqual(titles("s", "posts"), ["Theses"]);
});

test("Alt+1..4 pick the topics, read from the key's code; other keys do not", () => {
  const key = (code: string, altKey = true) => topicKey({ altKey, ctrlKey: false, metaKey: false, code });
  assert.equal(key("Digit1"), "all");
  assert.equal(key("Digit4"), "posts");
  assert.equal(key("Digit5"), null);
  assert.equal(key("Digit2", false), null);
  assert.equal(key("KeyQ"), null);
});

test("picks: newest first, five kept, no figures stored, unreadable entries dropped", () => {
  const storage = store();
  let picks = readPicks(storage);
  for (const symbol of ["A", "B", "C", "D", "E", "F"]) picks = rememberPick(storage, picks, homeCoinRow(coin(symbol, symbol)));
  picks = rememberPick(storage, picks, homeCoinRow(coin("C", "C")));
  assert.deepEqual(picks.map((p) => p.name), ["C", "F", "E", "D", "B"]);
  assert.equal(picks[0]!.figures, undefined);
  assert.deepEqual(readPicks(storage).map((p) => p.name), ["C", "F", "E", "D", "B"]);
  assert.deepEqual(rememberPick(storage, [], postRow(thesis("Next leg", "e1", "Kai", "call", "AUG", 0), 0)), [], "posts are not remembered");
  assert.deepEqual(readPicks(store({ [PICKS_KEY]: '[{"key":"c:x","href":"javascript:alert(1)"},5,"x"]' })), []);
  assert.deepEqual(readPicks(store({ [PICKS_KEY]: "not json" })), []);
});

test("a picked coin keeps its Buy, without its price, and only while it names that coin", () => {
  const trade = { coin_type: SNOW.address, symbol: "SNOW", name: "Snowball", decimals: 9, icon_url: null, usd_price: "1.5", presale_id: null };
  const storage = store();
  rememberPick(storage, [], homeCoinRow({ ...SNOW, trade }));
  const [kept] = readPicks(storage);
  assert.deepEqual(kept!.trade, { ...trade, usd_price: null });
  assert.deepEqual(livePicks([kept!], [], () => undefined)[0]!.trade, kept!.trade);
  for (const bad of [{ ...trade, coin_type: "0xother::snow::SNOW" }, { ...trade, decimals: "9" }, "snow"]) {
    const row = readPicks(store({ [PICKS_KEY]: JSON.stringify([{ ...homeCoinRow(SNOW), trade: bad }]) }))[0]!;
    assert.equal(row.name, SNOW.name);
    assert.equal(row.trade, undefined);
  }
});

test("a person is never kept on the device, and one an older version kept is taken off it", () => {
  const kai = { ...personRow({ callsign: "kai", display_name: "Kai", avatar_url: "https://pictures.example/kai.webp" }) };
  const storage = store({ [PICKS_KEY]: JSON.stringify([kai, homeCoinRow(SNOW), { ...kai, key: "c:kai" }]) });
  const picks = readPicks(storage);
  assert.deepEqual(picks.map((pick) => pick.key), [homeCoinRow(SNOW).key]);
  assert.doesNotMatch(storage.getItem(PICKS_KEY)!, /kai/i);
  assert.deepEqual(rememberPick(storage, picks, kai), picks);
  assert.doesNotMatch(storage.getItem(PICKS_KEY)!, /kai/i);
});

test("a picked coin shows Home's live figures, or the market read's when Home does not list it", () => {
  const stale = rememberPick(store(), [], homeCoinRow(SNOW))[0]!;
  const live = homeCoinRow({ ...SNOW, marketCap: "$60K" });
  assert.equal(livePicks([stale], [live], () => undefined)[0]!.figures?.value, "$60K");
  assert.equal(livePicks([stale], [], () => undefined)[0]!.figures, undefined);
  const graduated = rememberPick(store(), [], homeCoinRow({ ...SNOW, kind: "graduated" }))[0]!;
  assert.equal(livePicks([graduated], [], () => undefined)[0]!.kind, "graduated", "known before its market is read");
  const market = (coinType: string): DatedMarket => ({
    coin_type: coinType, presale_id: null, lifecycle: "migrated", venue: "blast_curve", change_24h_bps: 340, launched_ms: null, readAtMs: 0,
    mobile_market: { market_cap_usd: "479000" } as DatedMarket["mobile_market"],
  });
  const read = livePicks([stale], [], () => market(SNOW.address))[0]!;
  assert.equal(read.figures?.value, "$479K");
  assert.equal(read.kind, "bonding", "a coin on its curve is listed as migrated too");
  assert.equal(read.figures?.change?.text, "+3.4%");
  assert.equal(livePicks([stale], [], () => market("0xother::snow::SNOW"))[0]!.figures, undefined);
});

test("a picked coin's market is asked for as its search result's was", () => {
  const picked = (coinType: string, href: string) => pickedListing({ ...homeCoinRow(coin("C", "C", { address: coinType, href })) })!;
  const sale = `0x${"7".repeat(64)}`;
  assert.deepEqual(listedMarketBatches([picked("0x9::nimbus::NIMBUS", `/presale/${sale}`)]), [[sale]]);
  assert.deepEqual(listedMarketBatches([picked("0x9::moon::MOON", "/coin/0x9::moon::MOON")]), [["0x9::moon::MOON"]]);
  // HARBOR is in our catalog without a pool, and the search service can still know its market.
  const harbor = listedType("HARBOR");
  assert.deepEqual(listedMarketBatches([picked(harbor, `/coin/${harbor}`)]), [[harbor]]);
});

test("the coins read gets a whole coin type as written, since the exact lookup matches its case", () => {
  const coinType = `0x${"ab".repeat(32)}::moon::MOON`;
  assert.equal(coinSearchQuery(`  ${coinType} `), coinType);
  assert.equal(coinSearchQuery("$MOON"), "moon");
  assert.equal(coinSearchQuery("0xABAB"), "0xabab");
});

test("a Home coin pasted without its leading zeros still matches its Home row", () => {
  const padded = coin("PAD", "Padded", { address: `0x${"0".repeat(8)}${"ab".repeat(28)}::moon::MOON` });
  const pasted = `0x${"ab".repeat(28)}::moon::MOON`;
  assert.deepEqual(homeCoinMatches([padded], coinSearchQuery(pasted).toLowerCase()).map((c) => c.symbol), ["PAD"]);
});

test("a phone's Search keeps five hot coins above other groups, for the eye and the arrow keys alike", () => {
  const cards = hotCoinCards(Array.from({ length: 9 }, (_, n) => coin(`C${n}`, `Coin ${n}`, { address: `0x${n}` })));
  const count = (phone: boolean, alone: boolean) => panelRowIds([], shownHotCoins(cards, { phone, alone })).length;
  assert.deepEqual([count(true, false), count(true, true), count(false, false)], [5, 8, 8]);
});

test("hotCoinCards keeps Home's order, drops a repeat, and carries the line and figures", () => {
  const hotCoin = (address: string, symbol: string) => coin(symbol, `${symbol} coin`, {
    address, href: `/coin/${address}`, marketCap: "$48.2K", spark: [1, 2, 3], sparkTrend: "up",
    change: { text: "+12.4%", dir: "up", bps: 1240 },
  });
  const cards = hotCoinCards([hotCoin("0xa", "AAA"), hotCoin("0xb", "BBB"), hotCoin("0xa", "AAA")]);
  assert.deepEqual(cards.map((card) => card.key), ["c:0xa", "c:0xb"]);
  assert.equal(cards[0]!.href, "/coin/0xa");
  assert.deepEqual(cards[0]!.spark, [1, 2, 3]);
  assert.equal(cards[0]!.value, "$48.2K");
  // The move means nothing without the window it covers, which Home lets the trader change.
  assert.equal(cards[0]!.label, "AAA coin, AAA, market cap $48.2K, +12.4% over 24 hours");
  const said = hotCoinCards([{ ...hotCoin("0xa", "AAA"), verified: true }, { ...hotCoin("0xb", "BBB"), verifiedCommunity: true }]);
  assert.deepEqual(said.map(({ verified, label }) => [verified, label.split(", ")[2]]), [[true, "Verified"], [true, "Verified community"]], "a card says the check it draws");
});

test("the cards show on the coin topics alone, and never over a typed term", () => {
  // A coin card is neither a person nor a post, and with a term the results are the answer.
  assert.deepEqual((["all", "coins", "people", "posts"] as const).map((topic) => showsHot("", topic)), [true, true, false, false]);
  assert.equal(showsHot("aaa", "all"), false);
});

test("the highlight walks the Hot cards first, then the rows", () => {
  const rows = [{ key: "c:0xb", href: "/coin/0xb", face: { kind: "coin", symbol: "BBB" } as const, name: "B", sub: "BBB", label: "B, BBB" }];
  const groups = [{ id: "people", title: "People", rows }];
  const cards = hotCoinCards([coin("AAA", "AAA coin", { address: "0xa", href: "/coin/0xa" })]);
  assert.deepEqual(panelRowIds(groups, cards), ["hot/c:0xa", "people/c:0xb"]);
  assert.deepEqual(panelRowIds(groups), ["people/c:0xb"]);
});

test("a full Sui address opens a public wallet without an account or a saved recent", () => {
  const raw = ` 0x${"3C".repeat(32)} `;
  const address = raw.trim().toLowerCase();
  const input = { raw, coins: [], people: [], recents: [], posts: [], answered: true };
  for (const topic of ["all", "people"] as const) {
    const groups = panelGroups({ ...input, topic });
    const row = groups[0]?.rows[0];
    assert.ok(row);
    assert.deepEqual(panelRowIds(groups), [`people/w:${address}`]);
    assert.equal(row.href, `/wallet/${address}`);
    assert.equal(row.sub, "Wallet profile");
    assert.ok(row.label.includes(address));
    assert.deepEqual(rememberPick(store(), [], row), []);
    const filled = panelGroups({ ...input, topic, people: rows(9, "p") })[0]!;
    assert.equal(filled.rows[0]?.href, row.href);
    assert.deepEqual(filled.rows.filter(option => option.prefetch), [row]);
    assert.equal(filled.rows.length, topic === "all" ? 3 : 8);
  }
  const early = panelGroups({ ...input, topic: "all", people: rows(2, "p"), posts: rows(1, "q"), answered: false });
  assert.deepEqual(panelRowIds(early), [`people/w:${address}`], "it does not wait for the coins, as people and theses do");
  for (const topic of ["coins", "posts"] as const) assert.deepEqual(panelGroups({ ...input, topic }), []);
  for (const text of ["0x3c", "kai", `0x${"zz".repeat(32)}`, `${address}::coin::COIN`, `@${address}`, `$${address}`]) {
    assert.deepEqual(panelGroups({ ...input, topic: "all", raw: text }), [], text);
  }
});

test("coins found for a pasted address stand below its wallet; for any other text they stand above people", () => {
  const address = `0x${"3c".repeat(32)}`;
  const input = { topic: "all" as const, coins: rows(2, "c"), people: [], recents: [], posts: rows(1, "q"), answered: true };
  const wallet = `people/w:${address}`;
  assert.deepEqual(panelRowIds(panelGroups({ ...input, raw: address })), [wallet, "coins/c:0", "coins/c:1", "posts/q:0"]);
  assert.deepEqual(panelRowIds(panelGroups({ ...input, raw: address, answered: false })), [wallet, "coins/c:0", "coins/c:1"]);
  for (const raw of ["kai", `${address}::coin::COIN`]) {
    assert.deepEqual(panelRowIds(panelGroups({ ...input, raw, people: rows(1, "p") })), ["coins/c:0", "coins/c:1", "people/p:0", "posts/q:0"], raw);
  }
});

test("two JOEYs use their own market cap or no figure, never the other coin or the unit price", () => {
  const coinType = "0x" + "ab".repeat(32) + "::joey::JOEY";
  const second = "0x" + "cd".repeat(32) + "::joey::JOEY";
  const joey = { coinType, key: coinType, symbol: "JOEY", name: "Joey", price: 0.00000152, iconUrl: null, presaleId: null, changePct: null };
  const market = { coin_type: coinType, presale_id: null, mobile_market: { market_cap_usd: "16700.00", change_1h_bps: null }, change_24h_bps: 150, lifecycle: "live", venue: "blast_curve", launched_ms: null, readAtMs: 3 * 3_600_000 + 1 };
  const row = listedCoinRow(joey, "/coin/one", market);
  assert.match(row.label, /market cap.*16.*7.*over 24 hours/);
  const threeHours = listedCoinRow(joey, "/coin/one", { ...market, change_24h_from_ms: 1 });
  assert.equal(threeHours.figures?.change?.period, "3h", "a coin recorded for three hours has no day behind its move");
  assert.match(threeHours.label, /over 3 hours$/);
  assert.doesNotMatch(row.label, /0\.00000152/);
  assert.equal(listedCoinRow({ ...joey, coinType: second }, "/coin/two", market).figures, undefined);
  assert.equal(listedCoinRow({ ...joey, presaleId: second }, "/coin/two", market).figures, undefined);
  assert.equal(listedCoinRow(joey, "/coin/one").figures, undefined);
  for (const retainedMarketAsOf of [null, 1000]) {
    const held = { ...market, retainedMarketAsOf };
    assert.equal(listedCoinRow(joey, "/coin/one", held).figures, undefined);
  }
  const listed = { ...joey, usdPrice: "0.00000152" };
  const sale = "0x" + "de".repeat(32);
  assert.deepEqual(listedMarketBatches([listed, listed, { ...listed, coinType: second, presaleId: sale }]), [[coinType, sale]]);
  assert.deepEqual(listedMarketBatches([]), []);
});
