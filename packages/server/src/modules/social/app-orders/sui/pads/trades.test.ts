import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";
import { bcs } from "@mysten/sui/bcs";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { USDC_COIN_TYPE as USDC } from "@blast/core/lib/sui/coin-types.ts";
import { evaluateAppTrade, tradeEnd, type NewerPackage } from "@blast/core/modules/sponsor/app-contracts.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import { AGGREGATOR_PACKAGE, simulationAbort } from "../../../../../../test/fixtures/modules/social/trades/fixtures.ts";
import { NOW, CURVE_NAMES, CURVES, padWorld, WALLET, type PadWorldOptions } from "../../../../../../test/fixtures/modules/social/app-orders/pads.ts";
import type { TradePrice } from "../../chains.ts";
import { createPadLaunches } from "./launches.ts";

const signal = new AbortController().signal;
const priced = (answer: object | null): TradePrice => {
  assert.ok(answer && !("refused" in answer), inspect(answer));
  return answer as TradePrice;
};
type Kind = NonNullable<ReturnType<typeof bcs.TransactionKind.parse>["ProgrammableTransaction"]>;

test("a price is the curve's own, with the launchpad's, the creator's and Blast's fees apart", async () => {
  // Popular's own quote_buy for one SUI on this curve, asked of mainnet: 563366150154 coins.
  const one = padWorld("popular_sui");
  const paid = 20_000_000n * 1_000_000_000n / 35_510_365_932n;
  const small = priced(await one.trades.price(one.ask("buy", { payAtoms: paid }), signal));
  assert.ok(small.receiveAtoms > 555_000_000_000n && small.receiveAtoms < 563_366_150_154n, String(small.receiveAtoms));

  const { trades, ask } = padWorld("popular_usdc", { flags: { taxBps: 200 } });
  const bought = priced(await trades.price(ask("buy"), signal));
  assert.deepEqual([bought.blastFeeBps, bought.blastFeeUsd], [30, 60_000n]);
  // 3% of the 19.94 USDC that reach the curve: 1% the launchpad's, 2% the creator's.
  assert.deepEqual(bought.launchpad, { feeBps: 100, feeUsd: 199_400n, creatorFeeBps: 200, creatorFeeUsd: 398_800n });
  const sold = priced(await trades.price(ask("sell"), signal));
  assert.deepEqual([sold.blastFeeBps, sold.blastFeeUsd, sold.minReceiveAtoms], [0, 0n, minOut(sold.receiveAtoms, 300)], "a sale pays Blast nothing");
});

test("every kind of curve is bought and sold with the least amount held at the end", async () => {
  for (const name of CURVE_NAMES) for (const side of ["buy", "sell"] as const) {
    const { trades, ask, reserved } = padWorld(name);
    const { minReceiveAtoms } = priced(await trades.price(ask(side), signal));
    const built = await trades.build({ ...ask(side), sender: WALLET, minReceiveAtoms }, signal);
    assert.ok(built && !("refused" in built), `${name} ${side} ${inspect(built)}`);
    assert.deepEqual([built.receive.minAtoms, built.receive.to, built.receive.promised], [minReceiveAtoms, WALLET, true]);

    const { commands, inputs } = bcs.TransactionKind.parse(reserved[0]!).ProgrammableTransaction!;
    // The three calls after them end the trade in time: gas.ts adds those to every trade.
    const [named, split, merge, transfer] = commands.slice(-7, -3);
    assert.deepEqual([named!.MoveCall!.function, named!.MoveCall!.typeArguments], ["value", [side === "buy" ? CURVES[name].coinType : USDC]]);
    assert.deepEqual(named!.MoveCall!.arguments[0], split!.SplitCoins!.coin);
    assert.deepEqual([split!.$kind, merge!.$kind, transfer!.$kind], ["SplitCoins", "MergeCoins", "TransferObjects"], `${name} ${side}`);
    assert.equal(BigInt(bcs.u64().fromBase64(inputs[split!.SplitCoins!.amounts[0]!.Input!]!.Pure!.bytes)), minReceiveAtoms);
    const fees = commands.filter((command) => command.TransferObjects).length - 1;
    assert.equal(fees, name === "popular_usdc" && side === "buy" ? 1 : 0, "a swap takes the fee itself, and a sale pays none");
  }
});

test("a launchpad that is off sells and does not buy, and only an app that knows its contract trades", async () => {
  const off = padWorld("suipump_third", { buying: { popular: true, suipump: false } });
  assert.deepEqual(await off.trades.price(off.ask("buy"), signal), { refused: "launchpad_off" });
  assert.deepEqual(await off.trades.build({ ...off.ask("buy"), sender: WALLET, minReceiveAtoms: 1n }, signal), { refused: "launchpad_off" });
  priced(await off.trades.price(off.ask("sell"), signal));
  assert.deepEqual(await off.trades.price(off.ask("sell", { contractsVersion: 1 }), signal), { refused: "app_update_needed" });
});

test("a curve that can't be bought now says why, and still sells", async () => {
  const cases: readonly (readonly [Parameters<typeof padWorld>[0], PadWorldOptions, string])[] = [
    ["popular_sui", { published: `0x${"9".repeat(64)}` }, "changed"],
    ["popular_sui", { flags: { sellOnly: true } }, "paused"],
    ["popular_sui", { flags: { phase: 1 } }, "launching"],
    ["popular_sui", { flags: { snipeStartMs: Date.parse("2026-12-27T23:39:30Z") } }, "launching"],
    ["popular_usdc", { flags: { vested: true } }, "locked"],
    ["suipump_third", { curve: { paused: true } }, "paused"],
    ["suipump_third", { curve: { version: "4" } }, "changed"],
    ["suipump_second", { curve: { created_at_ms: String(Date.parse("2026-12-27T23:39:50Z")) } }, "launching"],
    ["suipump_first", { curve: { current_grad_threshold: "918000000000" } }, "nearly_full"],
    ["suipump_first", { curve: { current_grad_threshold: "900000000000" } }, "nearly_full"],
  ];
  for (const [name, options, reason] of cases) {
    const { trades, ask } = padWorld(name, options);
    assert.deepEqual(await trades.price(ask("buy"), signal), { refused: "no_route", details: { reason } }, `${name} ${reason}`);
    assert.deepEqual(await trades.build({ ...ask("buy"), sender: WALLET, minReceiveAtoms: 1n }, signal), { refused: "no_route" });
    priced(await trades.price(ask("sell"), signal));
  }
  const full = padWorld("popular_sui", { curve: { status: 1 } });
  assert.deepEqual(await full.trades.price(full.ask("sell"), signal), { refused: "no_route", details: { reason: "graduating" } });
  for (const [name, curve] of [["popular_sui", { status: 2 }], ["suipump_first", { graduated: true }]] as const) {
    const { trades, ask } = padWorld(name, { curve });
    assert.equal(await trades.price(ask("buy"), signal), null, "its pool trades it like any coin");
  }
});

test("nothing is reserved when the price moved, the coins are gone or the dry run fails", async () => {
  const moved = padWorld("popular_sui");
  assert.deepEqual(await moved.trades.build({ ...moved.ask("buy"), sender: WALLET, minReceiveAtoms: 10n ** 15n }, signal), { refused: "price_changed" });
  for (const side of ["buy", "sell"] as const) {
    const otherFee = await moved.trades.build({ ...moved.ask(side, { feeBps: side === "buy" ? 0 : 30 }), sender: WALLET, minReceiveAtoms: 1n }, signal);
    assert.deepEqual(otherFee, { refused: "price_changed" }, "another fee than the price showed");
  }
  const poor = padWorld("popular_sui", { held: 1n });
  assert.deepEqual(await poor.trades.build({ ...poor.ask("sell"), sender: WALLET, minReceiveAtoms: 1n }, signal), { refused: "balance_changed" });
  const refused = padWorld("popular_sui", { dryRun: simulationAbort(AGGREGATOR_PACKAGE, "errors", 1) });
  assert.deepEqual(await refused.trades.build({ ...refused.ask("buy"), sender: WALLET, minReceiveAtoms: 1n }, signal), { refused: "price_changed" });
  assert.deepEqual([moved.reserved, poor.reserved, refused.reserved], [[], [], []]);
});

test("the app's list refuses a changed trade", async () => {
  async function kindOf(name: Parameters<typeof padWorld>[0], side: "buy" | "sell") {
    const { trades, ask, reserved } = padWorld(name);
    await trades.build({ ...ask(side), sender: WALLET, minReceiveAtoms: 1n }, signal);
    return bcs.TransactionKind.parse(reserved[0]!);
  }
  const refusal = (kind: Awaited<ReturnType<typeof kindOf>>, side: "buy" | "sell" = "buy") => evaluateAppTrade({ kind, side, sender: WALLET, contractsVersion: 2, endsBy: NOW + 180_000 });
  const curveCall = ({ commands }: Kind, name: string) => commands.find((command) => command.MoveCall?.module.includes("curve") && command.MoveCall.function === name)!.MoveCall!;
  const setPure = (kind: Kind, input: number, value: Uint8Array) => { kind.inputs[input]!.Pure = { bytes: Buffer.from(value).toString("base64") }; };

  for (const side of ["buy", "sell"] as const) {
    const referred = await kindOf("popular_sui", side);
    const call = curveCall(referred.ProgrammableTransaction!, side);
    setPure(referred.ProgrammableTransaction!, call.arguments.at(-2)!.Input!, bcs.option(bcs.Address).serialize(normalizeSuiAddress("0xbad")).toBytes());
    assert.equal(refusal(referred, side).allowed, false, "a referral");
  }
  for (const change of ["more", "elsewhere"] as const) {
    const kind = await kindOf("popular_usdc", "buy");
    assert.equal(refusal(kind).allowed, true);
    const { commands } = kind.ProgrammableTransaction!;
    const at = commands.findIndex((command) => command.TransferObjects);
    const { objects: [fee], address } = commands[at]!.TransferObjects!;
    const split = commands[fee!.NestedResult?.[0] ?? fee!.Result!]!.SplitCoins!;
    if (change === "more") setPure(kind.ProgrammableTransaction!, split.amounts[0]!.Input!, bcs.u64().serialize(100_000n).toBytes());
    else setPure(kind.ProgrammableTransaction!, address.Input!, bcs.Address.serialize(normalizeSuiAddress("0xbad")).toBytes());
    assert.equal(refusal(kind).allowed, false, change);
  }
  for (const name of ["popular_sui", "popular_usdc"] as const) for (const side of ["buy", "sell"] as const) {
    const kind = await kindOf(name, side);
    assert.equal(refusal(kind, side).allowed, true);
    assert.equal(refusal(kind, side === "buy" ? "sell" : "buy").allowed, false, `${name}: a ${side} held to the other side's fee`);
  }
  const free = await kindOf("popular_usdc", "buy");
  const { commands } = free.ProgrammableTransaction!;
  // The fee's own transfer goes to the wallet instead.
  commands.find((command) => command.TransferObjects)!.TransferObjects!.address = commands.at(-4)!.TransferObjects!.address;
  assert.equal(refusal(free).allowed, false, "no fee");
});

test("a coin's launchpad is looked up once, and trades go on without the indexer", async () => {
  const { launchId, coinType } = CURVES.popular_sui;
  const asked: string[] = [];
  const launchOf = createPadLaunches({ async coin(type) {
    asked.push(type);
    if (type === USDC) throw new Error("down");
    return { pad: type === coinType ? "popular" : "blast", launch_id: launchId, coin_type: type, market_cap_usd: null };
  } });
  for (let round = 0; round < 2; round += 1) {
    assert.equal(await launchOf(coinType), launchId);
    assert.equal(await launchOf("0x1::blast::BLAST"), null, "Blast's own launches are not another launchpad's");
    assert.equal(await launchOf(USDC), null);
  }
  assert.deepEqual(asked, [coinType, "0x1::blast::BLAST", USDC, USDC]);
});

test("once the listed contract refuses, a trade goes through its upgrade, and the app is told", async () => {
  const used = `0x${"9".repeat(64)}`;
  const after = { published: used, followUpgrades: true, switchedOff: "launchpad" } as const;
  for (const name of CURVE_NAMES) for (const side of ["buy", "sell"] as const) {
    const listed = CURVES[name].kind.packageId;
    const { trades, ask, reserved } = padWorld(name, { ...after, curve: name.startsWith("suipump") ? { version: "9" } : {} });
    const { minReceiveAtoms } = priced(await trades.price(ask(side), signal));
    const built = await trades.build({ ...ask(side), sender: WALLET, minReceiveAtoms }, signal);
    assert.ok(built && !("refused" in built), `${name} ${side} ${inspect(built)}`);
    assert.deepEqual(built.payload.newer_package, { listed, used });

    const { rest } = tradeEnd(bcs.TransactionKind.parse(reserved[0]!), 2)!;
    const kind = { $kind: "ProgrammableTransaction" as const, ProgrammableTransaction: rest };
    const calls = kind.ProgrammableTransaction!.commands.flatMap(({ MoveCall: call }) => (call ? [call.package] : []));
    assert.ok(calls.includes(used) && !calls.includes(listed));
    const verdict = (change?: (kind: Kind) => void, newerPackage: NewerPackage | null = { listed, used }) => {
      const copy = structuredClone(kind);
      change?.(copy.ProgrammableTransaction!);
      return evaluateAppTrade({ kind: copy, side, sender: WALLET, contractsVersion: 2, newerPackage }).allowed;
    };
    assert.equal(verdict(), true);
    assert.equal(verdict(undefined, null), false, "not named");
    assert.equal(verdict(undefined, { listed: AGGREGATOR_PACKAGE, used }), false, "only a launchpad's package can be newer");
    assert.equal(verdict(undefined, { listed: normalizeSuiAddress("0x2"), used }), false);
    assert.equal(verdict(({ commands }) => {
      const own = commands.findIndex(({ SplitCoins: split }) => split);
      const coin = { $kind: "NestedResult" as const, NestedResult: [own, 0] as [number, number] };
      const [value, split, merge, transfer] = commands.slice(-4);
      value!.MoveCall!.arguments = [coin];
      split!.SplitCoins!.coin = coin;
      merge!.MergeCoins!.destination = coin;
      transfer!.TransferObjects!.objects = [coin];
    }), false, "a coin that the trade did not give");
    assert.equal(verdict(({ commands }) => { commands.splice(-3, 2); }), false, "the least amount is not held");
    assert.equal(verdict(({ commands }) => { commands.splice(-4, 1, commands[0]!); }), false, "the coin is not named");
    assert.equal(verdict(({ commands }) => { commands.push(commands.at(-1)!); }), false, "something after the end");
  }
});

test("a newer contract is left alone while the listed one works, while it is off, and when its calls differ", async () => {
  const used = `0x${"9".repeat(64)}`;
  const sell = async (options: PadWorldOptions, side: "buy" | "sell" = "sell") => {
    const { trades, ask } = padWorld("popular_usdc", { published: used, ...options });
    return trades.build({ ...ask(side), sender: WALLET, minReceiveAtoms: 1n }, signal);
  };
  for (const side of ["buy", "sell"] as const) {
    const works = await sell({ followUpgrades: true }, side);
    assert.ok(works && !("refused" in works) && !("newer_package" in works.payload), side);
  }
  assert.deepEqual(await sell({ switchedOff: "launchpad" }), { refused: "price_changed" });
  const { trades, ask, reserved } = padWorld("popular_sui", { published: used, followUpgrades: true, switchedOff: "swap" });
  assert.ok("refused" in (await trades.build({ ...ask("sell"), sender: WALLET, minReceiveAtoms: 1n }, signal))!, "a swap's refusal is no reason for newer code");
  assert.equal(reserved.length, 0);
  const other = { published: `0x${"8".repeat(64)}`, followUpgrades: true, switchedOff: "launchpad", otherCalls: true } as const;
  assert.deepEqual(await sell(other), { refused: "price_changed" });
  assert.deepEqual(await sell(other, "buy"), { refused: "no_route" });
});
