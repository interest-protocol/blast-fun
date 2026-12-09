import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_TRADE_PRESETS } from "@blast/core/modules/social/contracts/settings.ts";

import {
  adoptTradePresets,
  claimTradePresets,
  markTradePresetsSaved,
  readTradePresets,
  TRADE_PRESETS_KEY,
  TRADE_PRESETS_PENDING_KEY,
  tradePresetLabel,
  tradePresetsChangeMark,
  tradePresetsNow,
  tradePresetsPending,
  validateTradePresets,
  writeDeviceTradePresets,
} from "./trade-preset-amounts.ts";

/**
 * 0175: this device's copy of the account's amount presets. Anything stored
 * that no longer fits the rules reads as the defaults, a browser that refuses
 * to store them still lets the reader use and save them, and only the reader's
 * own change moves the mark a settings read is compared against.
 */

const ACCOUNT = "account-a";
const MINE = { buy: ["5", "10", "20", "max"], sell: ["10", "20", "30", "max"] } as const;

/** A device whose storage may refuse, as a private window's does. */
function device(refuse = false) {
  const values = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (refuse) throw new Error("quota");
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
    Event: class {
      readonly type: string;
      constructor(type: string) {
        this.type = type;
      }
    },
  };
  return values;
}

test.after(() => {
  delete (globalThis as { window?: unknown }).window;
});

test("0175: stored amounts outside the rules, or none at all, read as the defaults", () => {
  assert.deepEqual(readTradePresets(null), DEFAULT_TRADE_PRESETS);
  assert.deepEqual(readTradePresets("not json"), DEFAULT_TRADE_PRESETS);
  assert.deepEqual(readTradePresets(JSON.stringify({ buy: ["50"], sell: ["25"] })), DEFAULT_TRADE_PRESETS);
  // An older browser may hold `050`: it means `50`, so the row is kept, not thrown away.
  assert.deepEqual(readTradePresets(JSON.stringify({ buy: ["050", "01", "2", "max"], sell: MINE.sell })), {
    buy: ["50", "1", "2", "max"],
    sell: MINE.sell,
  });
  assert.deepEqual(readTradePresets(JSON.stringify({ buy: ["abc", "1", "2", "max"], sell: MINE.sell })), DEFAULT_TRADE_PRESETS);
  assert.deepEqual(readTradePresets(JSON.stringify(MINE)), MINE);
  // The same text reads back as the same object, so a render does not parse it again.
  assert.equal(readTradePresets(JSON.stringify(MINE)), readTradePresets(JSON.stringify(MINE)));
  assert.equal(validateTradePresets(MINE), true);
  assert.equal(validateTradePresets({ buy: MINE.buy }), false);
});

test("0175: the reader's own change moves the mark; the account's does not", () => {
  const values = device();
  const before = tradePresetsChangeMark();
  assert.equal(writeDeviceTradePresets(MINE, ACCOUNT), true);
  assert.deepEqual(readTradePresets(values.get(TRADE_PRESETS_KEY) ?? null), MINE);
  assert.equal(tradePresetsChangeMark(), before + 1);
  assert.equal(adoptTradePresets(DEFAULT_TRADE_PRESETS), true);
  assert.equal(tradePresetsChangeMark(), before + 1, "adoption is not a change of this device's");
  assert.equal(writeDeviceTradePresets({ buy: ["0", "1", "2", "max"], sell: MINE.sell }, ACCOUNT), false, "amounts outside the rules");
});

test("0175: a browser that refuses to store them still lets the reader use and save them", () => {
  const values = device(true);
  assert.equal(writeDeviceTradePresets(MINE, ACCOUNT), true, "the account save must not depend on storage");
  assert.equal(values.has(TRADE_PRESETS_KEY), false);
});

test("0175: the words on a preset button", () => {
  assert.equal(tradePresetLabel("buy", "50"), "$50");
  assert.equal(tradePresetLabel("sell", "25"), "25%");
  assert.equal(tradePresetLabel("buy", "max"), "Max");
  assert.equal(tradePresetLabel("sell", "max"), "Max");
});

test("0175: only amounts set on this device, and not yet kept by an account, are pending", () => {
  device();
  // The account's own amounts: there is nothing here to hand to anyone.
  assert.equal(adoptTradePresets(MINE), true);
  assert.equal(tradePresetsPending(ACCOUNT), false);

  // The reader sets their own: pending until an account keeps them.
  const own = { buy: ["7", "14", "21", "max"], sell: ["5", "10", "15", "max"] } as const;
  assert.equal(writeDeviceTradePresets(own, ACCOUNT), true);
  assert.equal(tradePresetsPending(ACCOUNT), true);
  markTradePresetsSaved(own);
  assert.equal(tradePresetsPending(ACCOUNT), false);

  // A save answering for amounts the reader has already changed again leaves the mark standing.
  assert.equal(writeDeviceTradePresets(MINE, ACCOUNT), true);
  markTradePresetsSaved(own);
  assert.equal(tradePresetsPending(ACCOUNT), true, "the account kept the older amounts, not these");
});

test("305: the pending mark names whose amounts they are", () => {
  const values = device();
  // A reader with no account: whoever signs in here next may have them.
  assert.equal(writeDeviceTradePresets(MINE, null), true);
  assert.equal(tradePresetsPending(ACCOUNT), true);
  assert.equal(tradePresetsPending("account-b"), true);

  // An account's own amounts are that account's alone.
  assert.equal(writeDeviceTradePresets(MINE, ACCOUNT), true);
  assert.equal(tradePresetsPending(ACCOUNT), true);
  assert.equal(tradePresetsPending("account-b"), false, "another account is never handed them");

  // An older page's bare `true` names no owner, so it hands nothing up.
  values.set(TRADE_PRESETS_PENDING_KEY, "true");
  assert.equal(tradePresetsPending(ACCOUNT), false);

  // Signed in, but the account is not known yet: nobody is handed them.
  assert.equal(writeDeviceTradePresets(MINE, undefined), true);
  assert.equal(tradePresetsPending(ACCOUNT), false);
  assert.equal(tradePresetsPending("account-b"), false);
});

test("0175: a storage that starts refusing leaves the page's own mark in charge", () => {
  const values = device();
  // The reader's amounts are stored and marked pending.
  assert.equal(writeDeviceTradePresets(MINE, ACCOUNT), true);
  assert.equal(tradePresetsPending(ACCOUNT), true);
  assert.deepEqual(tradePresetsNow(), MINE);

  // Storage fills up. The stored `true` can no longer be cleared, so it stops counting.
  const window = (globalThis as { window?: { localStorage: { setItem: (key: string, value: string) => void } } }).window!;
  window.localStorage.setItem = () => {
    throw new Error("quota");
  };
  const theirs = { buy: ["50", "100", "500", "max"], sell: ["25", "50", "75", "max"] } as const;
  assert.equal(adoptTradePresets(theirs), true, "the account's amounts are still used on this page");
  assert.deepEqual(tradePresetsNow(), theirs, "the page's own copy, not the row storage still holds");
  assert.equal(values.get(TRADE_PRESETS_KEY) === JSON.stringify(theirs), false, "storage kept the old row");
  assert.equal(tradePresetsPending(ACCOUNT), false, "nothing here is this reader's to hand to the next account");
});

test("0175: another tab's stored amounts beat the copy this page kept when its write was refused", () => {
  const values = device();
  const theirs = { buy: ["50", "100", "500", "max"], sell: ["25", "50", "75", "max"] } as const;
  assert.equal(adoptTradePresets(theirs), true);

  // This page's own write is refused, so it holds the reader's amounts itself.
  const window = (globalThis as { window?: { localStorage: { setItem: (key: string, value: string) => void } } }).window!;
  const refuse = () => {
    throw new Error("quota");
  };
  window.localStorage.setItem = refuse;
  assert.equal(writeDeviceTradePresets(MINE, ACCOUNT), true);
  assert.deepEqual(tradePresetsNow(), MINE);

  // Another tab then writes amounts of its own: that row is newer than this page's copy.
  const newer = { buy: ["1", "2", "3", "max"], sell: ["1", "2", "3", "max"] } as const;
  values.set(TRADE_PRESETS_KEY, JSON.stringify(newer));
  assert.deepEqual(tradePresetsNow(), newer, "the other tab's amounts, not this page's");
});

test("305: a claim storage refuses to keep never hands the amounts to the next account", () => {
  const values = device();
  assert.equal(writeDeviceTradePresets(MINE, null), true);

  // Storage fills up just as the signed-in account claims them.
  const window = (globalThis as { window?: { localStorage: { setItem: (key: string, value: string) => void } } }).window!;
  window.localStorage.setItem = () => {
    throw new Error("quota");
  };
  claimTradePresets(ACCOUNT);
  assert.equal(tradePresetsPending(ACCOUNT), true, "this page still hands them to the account that claimed them");
  assert.equal(tradePresetsPending("account-b"), false);
  assert.equal(values.has(TRADE_PRESETS_PENDING_KEY), false, "the owner-less mark is gone, so a reload hands nothing on");
});

test("305: the page's own mark lapses once another tab stores different amounts", () => {
  const values = device();
  const window = (globalThis as { window?: { localStorage: { setItem: (key: string, value: string) => void } } }).window!;
  window.localStorage.setItem = () => {
    throw new Error("quota");
  };
  assert.equal(writeDeviceTradePresets(MINE, ACCOUNT), true);
  assert.equal(tradePresetsPending(ACCOUNT), true);

  values.set(TRADE_PRESETS_KEY, JSON.stringify({ buy: ["1", "2", "3", "max"], sell: ["1", "2", "3", "max"] }));
  assert.equal(tradePresetsPending(ACCOUNT), false, "the stored amounts are no longer the ones this page marked");
});

test("305: a mark another tab cleared is not brought back by this page's memory", () => {
  const values = device();
  // A reader with no account sets amounts here; every tab shares the stored mark.
  assert.equal(writeDeviceTradePresets(MINE, null), true);
  assert.equal(tradePresetsPending("account-b"), true);

  // Another tab saves them for its account and clears the shared mark.
  values.delete(TRADE_PRESETS_PENDING_KEY);
  assert.equal(tradePresetsPending("account-b"), false, "this page's old owner-less mark no longer counts");
  assert.equal(tradePresetsPending(ACCOUNT), false);
});
