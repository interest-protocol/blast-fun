import assert from "node:assert/strict";
import test from "node:test";
import { PROFILE_PNL } from "../../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import type { PnlReplay as ReplayRead } from "@blast/core/web/contracts/pnl.ts";
import { sharedPnlReplaySchema } from "@blast/core/web/contracts/pnl-card-sharing.ts";
import { cardReplay, replayScope, sharedReplay, shareQuery } from "./card-replay.ts";
import type { PnlCard } from "./pnl-card.ts";
import { canPlay, replayFrame } from "./pnl-replay.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { PnlReplayArt } from "./PnlReplayCard.tsx";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const asset = PROFILE_PNL.assets[0]!;
const cents = (usd: number) => usd.toFixed(2);
/** The server's answer for a coin: [day, market cap, what the position had made by then]. */
const coinRead = (points: readonly (readonly [day: number, cap: number | null, made: number | null])[], trades: ReturnType<typeof trade>[]) => {
  const times = points.map(([day]) => NOW + day * DAY);
  return {
    replay: "coin" as const, range: null, coin_type: asset.coin_type, start_ms: times[0] ?? NOW, end_ms: times.at(-1) ?? NOW,
    points: points.map(([, value_usd, pnl_usd], i) => ({ at_ms: times[i]!, value_usd, pnl_usd })), trades,
  };
};
const portfolioRead = (points: readonly (readonly [day: number, made: number])[], trades: ReturnType<typeof trade>[] = [], range: "1w" | "all" = "all") => ({
  replay: "portfolio" as const, range, coin_type: null, start_ms: NOW - 7 * DAY, end_ms: NOW,
  points: points.map(([day, value_usd]) => ({ at_ms: NOW + day * DAY, value_usd })), trades,
});
const trade = (at_ms: number, side: "buy" | "sell", usd: number) => ({ at_ms, side, coin_type: asset.coin_type, symbol: asset.symbol, icon_url: null, usd });

test("a coin card replays its market cap with the trades and lands on the exact figures", () => {
  const bought = { ...asset, invested_usd: "240.00" };
  const card = { callsign: "nova", figures: asset, asset: bought, period: "Since launch" as const, returnText: "+33.3%" };
  assert.deepEqual(replayScope(card), { coin: asset.coin_type, trade: "all" });
  const replay = cardReplay(card, coinRead([[-2, 10_000, 0], [-1.5, null, null], [-1, 20_000, 40], [0, 30_000, 79.6]], [trade(NOW - 2 * DAY, "buy", 240)]), NOW)!;
  assert.equal(replay.kind, "trade");
  assert.equal(replay.status, "Open position");
  assert.deepEqual(replay.facts[0], ["Invested", "$240.00"]);
  assert.deepEqual(replay.marks.map(mark => [mark.word, mark.value]), [["Bought", 10_000]]);
  assert.equal(replay.entry, undefined, "one buy is its own average");
  const end = replayFrame(replay, 1);
  assert.equal(end.pnl, "+$80.00");
  assert.equal(end.pct, "+33.3%");
  assert.equal(end.tag, "$30K");
});

test("a range card replays the server line, and its daily marks when that line is empty", () => {
  const card = { callsign: "nova", days: 7 as const, figures: PROFILE_PNL.totals, values: [0, -50, -170], returnText: "−12%" };
  assert.deepEqual(replayScope(card), { range: "1w" });
  const fallback = cardReplay(card, portfolioRead([], [], "1w"), NOW)!;
  assert.deepEqual(fallback.line.map(p => [p.at, p.pnl]), [[NOW - 2 * DAY, 0], [NOW - DAY, -50], [NOW, -170]]);
  const read = cardReplay(card, portfolioRead([[-7, 0], [0, -169.5]], [trade(NOW - DAY, "sell", 10)], "1w"), NOW)!;
  assert.equal(read.line.at(-1)!.pnl, -170);
  assert.deepEqual(read.facts.at(-1), ["Trades", "1"]);
  const elsewhere = portfolioRead([[-7, 0], [0, 90]], [], "1w");
  assert.deepEqual(cardReplay(card, elsewhere, NOW)!.line, fallback.line, "a line that ends on another figure is not drawn");
  assert.equal(cardReplay({ ...card, values: undefined }, elsewhere, NOW), null);
  assert.equal(read.status, "7 days");
  // The answer for anyone names no pictures. The profile has each coin's own.
  const pictured = cardReplay({ ...card, coins: [{ ...asset, icon_url: "https://i.blast.test/coin.png" }] }, portfolioRead([[-7, 0], [0, -170]], [trade(NOW - DAY, "buy", 10)], "1w"), NOW)!;
  assert.deepEqual([read.marks[0]!.icon, pictured.marks[0]!.icon], [null, "https://i.blast.test/coin.png"]);
  assert.equal(cardReplay({ callsign: "nova", figures: PROFILE_PNL.totals }, portfolioRead([]), NOW), null, "all time needs a line");
});

test("one wallet's card asks for that wallet alone and says so", () => {
  const wallet = "0x" + "a".repeat(64);
  assert.deepEqual(replayScope({ callsign: "nova", figures: PROFILE_PNL.totals, wallet }), { range: "all", wallet });
  const whole = { callsign: "nova", figures: PROFILE_PNL.totals, wallet };
  const status = (days?: 7 | 30) => cardReplay({ ...whole, days }, portfolioRead([[-7, 0], [0, -170]]), NOW)!.status;
  assert.deepEqual([status(), status(7), status(30)], ["Wallet · All time", "Wallet · 7 days", "Wallet · 30 days"]);
  const card = { callsign: "nova", figures: asset, asset: { ...asset, invested_usd: "240.00" }, wallet };
  assert.deepEqual(replayScope(card), { coin: asset.coin_type, trade: "all", wallet });
  assert.equal(cardReplay(card, coinRead([], []), NOW)!.status, "Wallet · Open");
});

test("an approximate total replays as the record reads it, ≈ and the skipped coins on the card, its video and PNG", () => {
  const card = { callsign: "nova", figures: PROFILE_PNL.totals, note: "Skips BCAT, NPCS and 4 more" };
  const replay = cardReplay(card, portfolioRead([[-7, 0], [0, -160]]), NOW)!;
  assert.equal(replay.approximate, true);
  assert.equal(replay.note, "Skips BCAT, NPCS and 4 more");
  assert.equal(replayFrame(replay, 1).pnl, "≈\u00a0−$170.00", "the same total the profile shows");
  const art = renderToStaticMarkup(<PnlReplayArt replay={replay} progress={1} />);
  assert.match(art, />Skips BCAT, NPCS and 4 more<\/text>/);
  assert.match(art, /aria-label="[^"]*≈\u00a0−\$170\.00\. Skips BCAT, NPCS and 4 more"/);
  const exact = cardReplay({ callsign: "nova", figures: PROFILE_PNL.totals, values: [0, -170] }, portfolioRead([]), NOW)!;
  assert.equal(exact.approximate, undefined);
  assert.doesNotMatch(renderToStaticMarkup(<PnlReplayArt replay={exact} progress={1} />), /Skips/);
});

test("the playhead is the end of the artwork, even when seeking back from the PNG", () => {
  const replay = cardReplay({ callsign: "nova", figures: PROFILE_PNL.totals, values: [0, 7, -170] }, portfolioRead([]), NOW)!;
  const draw = (progress: number) => renderToStaticMarkup(<PnlReplayArt replay={replay} progress={progress} />);
  const start = draw(0);
  assert.doesNotMatch(start, /polyline|Realized|Unrealized|170\.00/);
  const end = draw(1);
  assert.match(end, /Realized/);
  assert.match(end, /Unrealized/);
  assert.match(end, /−\$170\.00/);
  for (const progress of [1, .75, .5, .25, .01]) {
    const svg = draw(progress);
    const points = /<polyline points="([^"]+)"/.exec(svg)![1]!.split(" ");
    const xs = points.map(pair => Number(pair.split(",")[0]));
    assert.equal(Math.max(...xs), 25 + progress * 310);
    if (progress < 1) assert.doesNotMatch(svg, /Realized|Unrealized|170\.00/);
  }
});

test("coin returns move before rounded cents change, with no future trades or final percentage", () => {
  const small = { ...asset, invested_usd: "0.07" };
  const replay = cardReplay({ callsign: "nova", figures: { ...asset, total_usd: "-0.01" }, asset: small, returnText: "−14.29%" },
    coinRead([[-1, 100, 0], [-.5, 93, -0.005], [0, 86, -0.01]], [trade(NOW - DAY, "buy", .07), trade(NOW, "sell", .06)]), NOW)!;
  assert.equal(replayFrame(replay, .25).pnl, "$0.00");
  assert.equal(replayFrame(replay, .25).tone, "down");
  const part = renderToStaticMarkup(<PnlReplayArt replay={replay} progress={.25} />);
  assert.match(part, />−3\.6%<\/text>/);
  assert.doesNotMatch(part, />S<\/text>|14\.29%/);
  const end = renderToStaticMarkup(<PnlReplayArt replay={replay} progress={1} />);
  assert.match(end, />S<\/text>/);
  assert.match(end, />−14\.29%<\/text>/);
  assert.match(end, /−\$0\.01 on \$0\.07 invested/);
});

test("a position card names its first buy and last sale, and the average of several buys", () => {
  const closed = { ...asset, tracked_balance: "0", total_usd: "60.00", invested_usd: "150.00" };
  const read = (trades: ReturnType<typeof trade>[]) => cardReplay({ callsign: "nova", figures: closed, asset: closed, returnText: "+40%" },
    coinRead([[-3, 10_000, 0], [-2, 20_000, 100], [-1, 30_000, 80], [0, 40_000, 60]], trades), NOW)!;
  const art = renderToStaticMarkup(<PnlReplayArt replay={read([trade(NOW - 3 * DAY, "buy", 100), trade(NOW - 2 * DAY, "buy", 50),
    trade(NOW - DAY, "sell", 90), trade(NOW, "sell", 120)])} progress={1} />);
  assert.match(art, />Closed position</);
  assert.match(art, />Bought \$10K<.*>Sold \$40K</);
  assert.equal(art.match(/>Sold /g)!.length, 1);
  assert.match(art, />Avg entry \$12K</);
  const held = read([...Array.from({ length: 60 }, (_, i) => trade(NOW - 3 * DAY + i, i === 31 ? "sell" : "buy", 10))]);
  assert.deepEqual(held.marks.flatMap(mark => mark.word ?? []), ["Bought", "Sold"], "thinning a crowd of marks never drops the one sale");
  const early = read([trade(NOW - 2.5 * DAY, "buy", 100), trade(NOW, "sell", 120)]);
  assert.deepEqual(early.marks.map(mark => [mark.word, mark.value]), [["Bought", undefined], ["Sold", 40_000]]);
  assert.match(renderToStaticMarkup(<PnlReplayArt replay={early} progress={1} />), />Bought<.*>Sold \$40K</, "a buy the coin had no price at says no figure");
  const many = Array.from({ length: 100 }, (_, i) => trade(i === 99 ? NOW : NOW - 2 * DAY + i, i % 2 ? "sell" : "buy", 10));
  const latest = read(many);
  assert.deepEqual(latest.marks.flatMap(mark => mark.word ?? []), ["Sold"], "older trades are missing, so the first one shown is not the first buy");
  assert.equal(latest.entry, undefined, "nor is their average the position's");
});

test("a reopened coin plays the position on the card with that position's own money", () => {
  // $100 sold out for $120, then $50 bought again and worth $65 now.
  const reopened = { ...asset, invested_usd: "150.00",
    last_closed_trade: { invested_usd: "100.00", realized_usd: "20.00" },
    open_trade: { invested_usd: "50.00", realized_usd: "0.00" } };
  const card = (period: "Open trade" | "Last closed trade", total: number, returnText: string) => ({
    callsign: "nova", asset: reopened, period, returnText, figures: { realized_usd: "0.00", unrealized_usd: "0.00", total_usd: cents(total) } });
  const open = card("Open trade", 15, "+30%");
  assert.deepEqual(replayScope(open), { coin: asset.coin_type, trade: "open" });
  const now = cardReplay(open, coinRead([[-2, 10_000, 0], [-1, 11_000, 5], [0, 13_000, 14.98]], [trade(NOW - 2 * DAY, "buy", 50)]), NOW)!;
  assert.deepEqual([now.status, now.facts[0], replayFrame(now, 0).pnl, replayFrame(now, .5).pnl, replayFrame(now, .5).pct, replayFrame(now, 1).pnl, replayFrame(now, 1).pct],
    ["Open position", ["Invested", "$50.00"], "$0.00", "+$5.00", "+10%", "+$15.00", "+30%"]);
  const closed = card("Last closed trade", 20, "+20%");
  assert.deepEqual(replayScope(closed), { coin: asset.coin_type, trade: "closed" });
  const before = cardReplay(closed, coinRead([[-6, 5_000, 0], [-5.5, 5_500, 10], [-5, 6_000, 20]], [trade(NOW - 6 * DAY, "buy", 100), trade(NOW - 5 * DAY, "sell", 120)]), NOW)!;
  assert.deepEqual([before.status, before.facts[0], before.line.at(-1)!.at, replayFrame(before, 1).pnl], ["Closed position", ["Invested", "$100.00"], NOW - 5 * DAY, "+$20.00"]);
  const other = cardReplay(closed, coinRead([[-6, 5_000, 0], [-5.5, 5_500, 10], [-5, 6_000, 35]], [trade(NOW - 6 * DAY, "buy", 100), trade(NOW - 5 * DAY, "sell", 135)]), NOW)!;
  assert.deepEqual([other.line, other.amounts, replayFrame(other, 1).pnl], [[], [100, 120], "+$20.00"], "a line that ends on another result is not drawn");
  // An open position's price may have moved since the read, but not to another result.
  const elsewhere = cardReplay(open, coinRead([[-2, 10_000, 0], [-1, 11_000, 5], [0, 13_000, 9]], [trade(NOW - 2 * DAY, "buy", 50)]), NOW)!;
  assert.deepEqual([elsewhere.line, elsewhere.amounts], [[], [50, 65]]);
});

test("a second buy counts from its own day, and one whose older trades are missing keeps the exact start", () => {
  const twice = { ...asset, invested_usd: "150.00" };
  const read = coinRead([[-2, 10_000, 0], [-1, 11_000, 10], [0, 12_000, 30]], [trade(NOW - DAY, "buy", 50)]);
  const replay = cardReplay({ callsign: "nova", figures: { ...asset, total_usd: "30.00" }, asset: twice, returnText: "+20%" }, read, NOW)!;
  assert.deepEqual(replay.line.map(point => point.pct), [0, 10 / 150 * 100, 30 / 150 * 100]);
});

test("a coin without the prices for a line plays its two amounts, and never says a price nobody saw", () => {
  const thin = { ...asset, invested_usd: "240.00" };
  const card = { callsign: "nova", figures: asset, asset: thin, returnText: "+33.3%" };
  const buy = [trade(NOW - 2 * DAY, "buy", 240)];
  const unread: [string, ReturnType<typeof coinRead>][] = [
    ["no price at all", coinRead([[-2, null, null], [0, null, null]], buy)],
    ["one price", coinRead([[-2, 10_000, 0], [0, null, null]], buy)],
    ["nothing known between the first and the last", coinRead([[-2, 10_000, 0], [-1, null, null], [0, 12_000, 80]], buy)],
    ["no price now", coinRead([[-2, 10_000, 0], [-1, 11_000, 5], [0, null, null]], buy)],
    ["a cost nobody knows at the end", coinRead([[-2, 10_000, 0], [-1, 11_000, 5], [0, 12_000, null]], buy)],
  ];
  for (const [name, read] of unread) {
    const replay = cardReplay(card, read, NOW)!;
    assert.deepEqual([replay.line, replay.amounts, canPlay(replay)], [[], [240, 320], true], name);
    const draw = (progress: number) => renderToStaticMarkup(<PnlReplayArt replay={replay} progress={progress} />);
    assert.deepEqual([0, .5, .75, 1].map(at => replayFrame(replay, at).pnl), ["$0.00", "$0.00", "+$40.00", "+$80.00"], name);
    assert.doesNotMatch(draw(.5), /With profit/, "how it ended is not told early");
    assert.doesNotMatch(draw(.75), /33\.3%|\$320\.00/);
    assert.match(draw(1), />\+33\.3%<.*>Invested<.*>\$240\.00<.*>With profit<.*>\$320\.00</);
    assert.doesNotMatch(draw(1), /polyline|Market cap/);
  }
  const second = (total_usd: string) => cardReplay({ ...card, figures: { ...asset, total_usd } }, unread[0]![1], NOW)!.facts[1];
  assert.deepEqual(["-40.00", "0.00"].map(second), [["With loss", "$200.00"], ["Even", "$240.00"]]);
  assert.equal(cardReplay({ ...card, figures: { ...asset, total_usd: null } }, unread[0]![1], NOW), null, "no figure, no card to play");
  assert.equal(cardReplay({ ...card, asset: { ...asset, invested_usd: undefined } }, unread[0]![1], NOW), null, "nor one with neither a line nor amounts");
});

/** What the server keeps for a shared card: its own read, and the numbers of the picture. */
function kept(card: PnlCard, read: ReplayRead) {
  const query = shareQuery(card)!;
  const usd = (name: string) => query.get(name);
  return sharedPnlReplaySchema.parse({
    callsign: card.callsign, avatar_url: card.avatar ?? null,
    figures: { total_usd: usd("total"), realized_usd: usd("realized"), unrealized_usd: usd("unrealized") },
    cost_usd: usd("cost"), return_points: query.has("return") ? Number(query.get("return")) : null, closed: query.has("closed"),
    wallet: query.has("wallet"), trade: query.get("trade"), read,
    coins: [card.asset ?? card.coins ?? []].flat().map(({ coin_type, icon_url }) => ({ coin_type, symbol: asset.symbol, icon_url })),
  });
}

test("a shared link plays the very card it was shared from", () => {
  const trades = [trade(NOW - 2 * DAY, "buy", 240), trade(NOW, "sell", 320)];
  const line = coinRead([[-2, 10_000, 0], [-1, 11_000, 5], [0, 30_000, 80]], trades);
  const bought = { ...asset, invested_usd: "240.00" };
  const coins = [{ coin_type: asset.coin_type, icon_url: "/coin.png" }];
  const wallet = "0x" + "a".repeat(64);
  const sold = { ...bought, tracked_balance: "0", last_closed_trade: { invested_usd: "240.00", realized_usd: "80.00" } };
  const cards: [string, PnlCard, ReplayRead][] = [
    ["an open position", { callsign: "nova", avatar: "/nova.webp", figures: asset, asset: bought, period: "Since launch", returnText: "+33.33%" }, line],
    ["a closed trade of one wallet", { callsign: "nova", avatar: null, figures: asset, asset: sold, period: "Last closed trade", returnText: "+1,234%", wallet }, line],
    ["a coin without prices", { callsign: "nova", avatar: null, figures: asset, asset: sold, period: "Since launch", returnText: null }, coinRead([[-2, null, null], [0, null, 79.6]], trades)],
    ["seven days", { callsign: "nova", avatar: null, days: 7, figures: PROFILE_PNL.totals, returnText: "−12%", coins }, portfolioRead([[-7, 0], [0, -169.5]], trades, "1w")],
  ];
  for (const [name, card, read] of cards) {
    const own = cardReplay(card, read, NOW);
    assert.ok(own, name);
    assert.deepEqual(sharedReplay(kept(card, read)), own, name);
  }
});

test("a shared card without a line, a name or an exact total keeps its picture", () => {
  const card = { callsign: "nova", figures: PROFILE_PNL.totals };
  assert.equal(sharedReplay(kept(card, portfolioRead([]))), null, "a portfolio needs a line");
  const coin = kept({ callsign: "nova", figures: asset, asset }, coinRead([[-1, 1, 0], [0, 2, 1]], [trade(NOW - DAY, "buy", 1)]));
  assert.equal(sharedReplay({ ...coin, coins: [] }), null, "our records do not know the coin's name");
  assert.equal(shareQuery({ ...card, note: "Skips BCAT" }), null);
  assert.equal(shareQuery({ ...card, figures: { ...card.figures, total_usd: null } }), null);
});
