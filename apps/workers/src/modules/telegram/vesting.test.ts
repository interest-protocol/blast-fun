import assert from "node:assert/strict";
import test from "node:test";
import { vestingPost } from "./vesting.ts";
import { buyerLabel } from "./buyer.ts";
import { choose, message } from "./message.ts";

const id = "0x" + "1".repeat(64);
const row = { id, launch: id, coin: id + "::coin::COIN", digest: "A".repeat(43), total: "10672914546573066",
  decimals: 9, ms: "1797313383673", logo: null, symbol: "COIN", creator: id, launcher: null, sale_creator: null, cancelable: false, presale: false,
  terms: { kind: "checkpoints" as const, checkpoints: [{ timestamp_ms: "1827662400000", cumulative_amount: "10672914546573066" }] } };

test("a holder lock stays separate from launches, retains precise atoms and the schedule link", () => {
  const post = vestingPost(row)!;
  const launch = { ...post, kind: "launch" as const };
  assert.deepEqual(choose([post, launch, launch, launch], 0, []), [post]);
  assert.deepEqual(choose([launch, post, launch, launch], 0, []), [launch]);
  const body = message([post], post.ms);
  assert.match(body.text, /10,672,914\.546573066/);
  assert.match(body.text, /1 Dec 2027 · 12:00 UTC/);
  assert.doesNotMatch(body.text, /Dev vested/);
  assert.ok(body.reply_markup.inline_keyboard[0]![0]!.url.endsWith(id));
});

test("cancelable dev vesting discloses the cliff, end and authority", () => {
  const post = vestingPost({ ...row, launcher: id, cancelable: true, terms: {
    kind: "linear", start_ms: "1797313383673", cliff_ms: "1000", period_ms: "1000", periods: "3" } })!;
  const body = message([post], post.ms);
  for (const word of ["Dev vested", "Cliff", "Ends", "Cancelable", "3 periods"]) assert.ok(body.text.includes(word));
});

test("buyer names are additive and cannot inject Telegram markup", () => {
  assert.equal(buyerLabel("<fake>", "x&.sui"), "");
  const label = buyerLabel("blast_123", "star.sui");
  assert.match(label, /@blast_123.*star\.sui/);
  const post = vestingPost(row)!;
  const body = message([{ ...post, kind: "trade", trade: { side: "buy", actor: id,
    amount: "20", decimals: 0, unit: "SUI", asset: null } }], post.ms, label);
  assert.match(body.text, /star\.sui.*0x1111…1111/);
});

test("presales use the sale creator even when a different wallet launched the coin", () => {
  const other = "0x" + "2".repeat(64);
  assert.equal(vestingPost({ ...row, presale: true, launcher: other, sale_creator: id })?.lock?.dev, true);
  assert.equal(vestingPost({ ...row, presale: true, launcher: id, sale_creator: other })?.lock?.dev, false);
  assert.equal(vestingPost({ ...row, presale: true, launcher: id })?.lock?.dev, false);
});
