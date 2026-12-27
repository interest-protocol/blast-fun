import assert from "node:assert/strict";
import test from "node:test";

import { OrderReplacedError, takeOrderTurn } from "./order-turn.ts";

const moon = { coinType: "0x5::moon::MOON", symbol: "MOON" };
const star = { coinType: "0x6::star::STAR", symbol: "STAR" };
const yes = async () => "signed";

test("orders on two coins, or of two wallets, stand side by side", async () => {
  const open = [takeOrderTurn("0xa", moon), takeOrderTurn("0xa", star), takeOrderTurn("0xb", moon)];
  assert.deepEqual(await Promise.all(open.map((turn) => turn.sign(yes, true))), ["signed", "signed", "signed"]);
});

test("a newer order on the same coin replaces the open one, however its type is written", async () => {
  const older = takeOrderTurn("0xc", moon);
  const newer = takeOrderTurn("0x0c", { ...moon, coinType: `0x${"0".repeat(63)}5::moon::MOON` });
  await assert.rejects(older.sign(() => assert.fail("the wallet is not asked"), true), OrderReplacedError);
  older.end();
  assert.equal(await newer.sign(yes, true), "signed", "the end of the older one takes nothing from it");
});

test("an approved order holds the next back until it ends, or for 30 seconds; signed terms do not", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  await takeOrderTurn("0xd", moon).sign(yes, false);
  const sent = takeOrderTurn("0xd", moon);
  await sent.sign(yes, true);
  assert.throws(() => takeOrderTurn("0xd", moon), /MOON order is still being sent/);
  sent.end();
  await takeOrderTurn("0xd", moon).sign(yes, true);
  t.mock.timers.tick(30_000);
  takeOrderTurn("0xd", moon);
});
