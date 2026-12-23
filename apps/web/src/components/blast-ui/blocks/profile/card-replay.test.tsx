import assert from "node:assert/strict";
import test from "node:test";
import { PROFILE_PNL } from "../../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { cardReplay, replayScope } from "./card-replay.ts";
import { replayFrame } from "./pnl-replay.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { PnlReplayArt } from "./PnlReplayCard.tsx";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const asset = PROFILE_PNL.assets[0]!;
const trade = (at_ms: number, side: "buy" | "sell", usd: number) => ({ at_ms, side, coin_type: asset.coin_type, symbol: asset.symbol, icon_url: null, usd });

test("a coin card replays its market cap with the trades and lands on the exact figures", () => {
  const card = { callsign: "nova", figures: asset, asset, period: "Since launch" as const, returnText: "+33.3%" };
  assert.deepEqual(replayScope(card), { coin: asset.coin_type });
  const replay = cardReplay(card, {
    replay: "coin", range: null, coin_type: asset.coin_type, start_ms: NOW - 2 * DAY, end_ms: NOW,
    points: [{ at_ms: NOW - 2 * DAY, value_usd: 10_000 }, { at_ms: NOW - DAY, value_usd: null }, { at_ms: NOW, value_usd: 30_000 }],
    trades: [trade(NOW - 2 * DAY, "buy", 240)],
  }, NOW)!;
  assert.equal(replay.kind, "trade");
  assert.equal(replay.status, "Open");
  assert.deepEqual(replay.facts, [["Invested", "$240"]]);
  assert.deepEqual(replay.marks.map(mark => [mark.word, mark.value]), [["Bought", 10_000]]);
  assert.equal(replay.entry, undefined, "one buy is its own average");
  const end = replayFrame(replay, 1);
  assert.equal(end.pnl, "+$80.00");
  assert.equal(end.pct, "+33.3%");
  assert.equal(end.tag, "$30K");
});

test("a range card replays the server line, and falls back to its daily marks without the read", () => {
  const card = { callsign: "nova", days: 7 as const, figures: PROFILE_PNL.totals, values: [0, -50, -170], returnText: "−12%" };
  assert.deepEqual(replayScope(card), { range: "1w" });
  const fallback = cardReplay(card, null, NOW)!;
  assert.deepEqual(fallback.line.map(p => [p.at, p.pnl]), [[NOW - 2 * DAY, 0], [NOW - DAY, -50], [NOW, -170]]);
  const read = cardReplay(card, {
    replay: "portfolio", range: "1w", coin_type: null, start_ms: NOW - 7 * DAY, end_ms: NOW,
    points: [{ at_ms: NOW - 7 * DAY, value_usd: 0 }, { at_ms: NOW, value_usd: -169.5 }],
    trades: [trade(NOW - DAY, "sell", 10)],
  }, NOW)!;
  assert.equal(read.line.at(-1)!.pnl, -170);
  assert.deepEqual(read.facts.at(-1), ["Trades", "1"]);
  assert.equal(read.status, "7 days");
  assert.equal(cardReplay({ callsign: "nova", figures: PROFILE_PNL.totals }, null, NOW), null, "all time needs the read");
  assert.equal(replayScope({ callsign: "nova", figures: PROFILE_PNL.totals, wallet: true }), null);
  const asset = PROFILE_PNL.assets[0]!;
  assert.deepEqual(replayScope({ callsign: "nova", figures: asset, asset }), { coin: asset.coin_type });
  assert.equal(replayScope({ callsign: "nova", figures: asset, asset, wallet: true }), null, "the replay counts every linked wallet, so one wallet's coin has none");
});

test("an approximate total replays as the record reads it, ≈ and the skipped coins on the card, its video and PNG", () => {
  const card = { callsign: "nova", figures: PROFILE_PNL.totals, note: "Skips BCAT, NPCS and 4 more" };
  const replay = cardReplay(card, {
    replay: "portfolio", range: "all", coin_type: null, start_ms: NOW - 7 * DAY, end_ms: NOW,
    points: [{ at_ms: NOW - 7 * DAY, value_usd: 0 }, { at_ms: NOW, value_usd: -160 }], trades: [],
  }, NOW)!;
  assert.equal(replay.approximate, true);
  assert.equal(replay.note, "Skips BCAT, NPCS and 4 more");
  assert.equal(replayFrame(replay, 1).pnl, "≈\u00a0−$170.00", "the same total the profile shows");
  const art = renderToStaticMarkup(<PnlReplayArt replay={replay} progress={1} />);
  assert.match(art, />Skips BCAT, NPCS and 4 more<\/text>/);
  assert.match(art, /aria-label="[^"]*≈\u00a0−\$170\.00\. Skips BCAT, NPCS and 4 more"/);
  const exact = cardReplay({ callsign: "nova", figures: PROFILE_PNL.totals, values: [0, -170] }, null, NOW)!;
  assert.equal(exact.approximate, undefined);
  assert.doesNotMatch(renderToStaticMarkup(<PnlReplayArt replay={exact} progress={1} />), /Skips/);
});

test("the playhead is the end of the artwork, even when seeking back from the PNG", () => {
  const replay = cardReplay({ callsign: "nova", figures: PROFILE_PNL.totals, values: [0, 7, -170] }, null, NOW)!;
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
  const replay = cardReplay({ callsign: "nova", figures: { ...asset, total_usd: "-0.01" }, asset, returnText: "−14.29%" }, {
    replay: "coin", range: null, coin_type: asset.coin_type, start_ms: NOW - DAY, end_ms: NOW,
    points: [{ at_ms: NOW - DAY, value_usd: 100 }, { at_ms: NOW, value_usd: 86 }],
    trades: [trade(NOW - DAY, "buy", .07), trade(NOW, "sell", .06)],
  }, NOW)!;
  assert.equal(replayFrame(replay, .25).pnl, "$0.00");
  assert.equal(replayFrame(replay, .25).tone, "down");
  const part = renderToStaticMarkup(<PnlReplayArt replay={replay} progress={.25} />);
  assert.match(part, />−3\.5%<\/text>/);
  assert.doesNotMatch(part, />S<\/text>|14\.29%/);
  const end = renderToStaticMarkup(<PnlReplayArt replay={replay} progress={1} />);
  assert.match(end, />S<\/text>/);
  assert.match(end, />−14\.29%<\/text>/);
  assert.match(end, /−\$0\.01 on \$0\.07 invested/);
});

test("a position card names its first buy and last sale, and the average of several buys", () => {
  const closed = { ...asset, tracked_balance: "0", total_usd: "60.00" };
  const read = (trades: ReturnType<typeof trade>[]) => cardReplay({ callsign: "nova", figures: closed, asset: closed, returnText: "+40%" }, {
    replay: "coin", range: null, coin_type: asset.coin_type, start_ms: NOW - 3 * DAY, end_ms: NOW,
    points: [0, 1, 2, 3].map(day => ({ at_ms: NOW - (3 - day) * DAY, value_usd: 10_000 * (day + 1) })), trades,
  }, NOW)!;
  const art = renderToStaticMarkup(<PnlReplayArt replay={read([trade(NOW - 3 * DAY, "buy", 100), trade(NOW - 2 * DAY, "buy", 50),
    trade(NOW - DAY, "sell", 90), trade(NOW, "sell", 120)])} progress={1} />);
  assert.match(art, />Bought \$10K<.*>Sold \$40K</);
  assert.equal(art.match(/>Sold /g)!.length, 1);
  assert.match(art, />Avg entry \$12K</);
  const held = read([...Array.from({ length: 60 }, (_, i) => trade(NOW - 3 * DAY + i, i === 31 ? "sell" : "buy", 10))]);
  assert.deepEqual(held.marks.flatMap(mark => mark.word ?? []), ["Bought", "Sold"], "thinning a crowd of marks never drops the one sale");
  const early = read([trade(NOW - 3 * DAY - 1, "buy", 100), trade(NOW, "sell", 120)]);
  assert.deepEqual(early.marks.map(mark => [mark.word, mark.value]), [["Bought", undefined], ["Sold", 40_000]]);
  assert.match(renderToStaticMarkup(<PnlReplayArt replay={early} progress={1} />), />Bought<.*>Sold \$40K</, "a buy the coin had no price at says no figure");
  const many = Array.from({ length: 100 }, (_, i) => trade(i === 99 ? NOW : NOW - 2 * DAY + i, i % 2 ? "sell" : "buy", 10));
  assert.deepEqual(read(many).marks.flatMap(mark => mark.word ?? []), ["Sold"], "older trades are missing, so the first one shown is not the first buy");
});

test("the last closed trade never replays a subsequent reopening as part of the same position", () => {
  const reopened = { ...asset, invested_usd: "150.00",
    last_closed_trade: { invested_usd: "100.00", realized_usd: "20.00" },
    open_trade: { invested_usd: "50.00", realized_usd: "0.00" } };
  const card = { callsign: "nova", asset: reopened, figures: reopened };
  for (const period of ["Open trade", "Last closed trade"] as const) {
    assert.equal(cardReplay({ ...card, period }, {
      replay: "coin", range: null, coin_type: asset.coin_type, start_ms: NOW - 2 * DAY, end_ms: NOW,
      points: [{ at_ms: NOW - 2 * DAY, value_usd: 100 }, { at_ms: NOW, value_usd: 140 }],
      trades: [trade(NOW - 2 * DAY, "buy", 100), trade(NOW - DAY, "sell", 120), trade(NOW, "buy", 50)],
    }, NOW), null);
  }
});
