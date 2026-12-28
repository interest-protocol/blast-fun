import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { typedAmount } from "../trade/trade-ticket.ts";
import { suiCoin, usdcCoin } from "../app-home/swap/swap-dialog-model.ts";
import {
  followAddress, followForm, followWallet, openCoin, openingCoin, openSide, openTradePage, readTradeAddress, writeTradeAddress,
} from "./trade-page-model.ts";

const MOON = coinKey("0xa1::moon::MOON")!;
const COMET = coinKey("0xb2::comet::COMET")!;
const read = (query: string) => readTradeAddress(new URLSearchParams(query));

test("an address opens the coin it was written for, and junk opens none", () => {
  assert.equal(writeTradeAddress({ coin: null }), "/portfolio");
  assert.deepEqual(read(writeTradeAddress({ coin: MOON }).split("?")[1]!), { coin: MOON });
  assert.deepEqual(read("coin=0x2::sui::SUI"), { coin: coinKey(SUI_COIN_TYPE) }, "a short coin type is the same coin");
  assert.deepEqual(read("type=bridge&coin=moon"), { coin: null });
});

test("a row or a link starts the form again on Buy; the form's own change goes on in the same form", () => {
  const open = openTradePage({ coin: MOON });
  const row = openCoin(openSide(open, MOON, "sell"), COMET);
  assert.deepEqual([row.coin, row.side, row.session], [COMET, "buy", 2]);
  assert.equal(openCoin(row, COMET), row, "the coin that is open stays as it was left");
  const flipped = followForm(row, MOON, "sell");
  assert.deepEqual([flipped.coin, flipped.side, flipped.session], [MOON, "sell", 2]);
  const back = followAddress(flipped, { coin: COMET });
  assert.deepEqual([back.coin, back.side, back.session], [COMET, "buy", 3]);
  assert.equal(followAddress(back, { coin: null }), back, "an address without a coin leaves the coin alone");
});

test("what was typed goes along when a guest signs in, and never from one wallet to the next", () => {
  const guest = openTradePage({ coin: MOON });
  guest.amounts.at(MOON, "buy").write(suiCoin(), typedAmount("2.5", 9));
  const mine = followWallet(guest, "0x1");
  assert.equal(mine.session, guest.session, "the form the guest typed in goes on");
  assert.equal(mine.amounts.at(MOON, "buy").read(SUI_COIN_TYPE)?.typed, "2.5");
  const theirs = followWallet(mine, "0x2");
  assert.notEqual(theirs.session, mine.session);
  assert.equal(theirs.amounts.at(MOON, "buy").read(SUI_COIN_TYPE), null);
  assert.equal(followWallet(theirs, null).amounts.at(MOON, "buy").pay(), null);
});

test("an amount belongs to its coin, its side and the coin it is paid in", () => {
  const { amounts } = openTradePage({ coin: MOON });
  const buy = amounts.at(MOON, "buy");
  buy.write(suiCoin(), typedAmount("10", 9));
  assert.equal(buy.read(usdcCoin().coinType), null, "10 SUI is not 10 USDC");
  assert.equal(amounts.at(MOON, "sell").read(SUI_COIN_TYPE), null);
  assert.equal(amounts.at(COMET, "buy").read(SUI_COIN_TYPE), null);
  buy.write(usdcCoin(), typedAmount("7", 6));
  assert.equal(buy.pay()?.symbol, "USDC", "it opens again on the coin last paid with");
  assert.equal(buy.read(SUI_COIN_TYPE)?.typed, "10");
});

test("the page opens on the first thing on the board, then the top of Trending", () => {
  assert.equal(openingCoin({ board: undefined, trending: [COMET] }), null, "the wallet is still read");
  assert.equal(openingCoin({ board: [MOON], trending: undefined }), MOON);
  assert.equal(openingCoin({ board: [], trending: undefined }), null);
  assert.equal(openingCoin({ board: null, trending: [COMET] }), COMET);
  assert.equal(openingCoin({ board: null, trending: null }), SUI_COIN_TYPE);
});
