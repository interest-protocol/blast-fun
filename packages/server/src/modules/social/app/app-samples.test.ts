import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, normalizeStructTag, toHex } from "@mysten/sui/utils";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { readWithdrawal } from "@blast/core/lib/sui/read-withdrawal.ts";
import { evaluateAppTrade, tradeEnd, type NewerPackage } from "@blast/core/modules/sponsor/app-contracts.ts";
import { evaluateWithdrawPolicy } from "@blast/core/modules/sponsor/policy.ts";
import { AFTERMATH_FEE_AMOUNT, buildSuiSamples, FEE_ON_SALE, LATEST_END } from "../../../../test/fixtures/modules/social/app-samples/build.ts";

type Kind = NonNullable<NonNullable<ReturnType<typeof bcs.TransactionData.parse>["V1"]>["kind"]["ProgrammableTransaction"]>;

const FOLDER = new URL("../../../../test/fixtures/modules/social/app-samples/", import.meta.url);
const samples = await buildSuiSamples();

if (process.env.APP_SAMPLES_WRITE === "1") {
  mkdirSync(FOLDER, { recursive: true });
  for (const [name, sample] of Object.entries(samples)) writeFileSync(new URL(`${name}.json`, FOLDER), `${JSON.stringify(sample, null, 2)}\n`);
}

type ToApprove = Readonly<{ bytes: string; newer_package?: NewerPackage }>;
/** As the signing route asks of a withdrawal of another coin than USDC. */
const endsInTime = (bytes: string) => (readWithdrawal(fromBase64(bytes))?.endMs ?? Infinity) <= LATEST_END;

const sideOf = (file: string): "buy" | "sell" => (file.startsWith("sui-sell-") ? "sell" : "buy");

const allowed = (file: string, { bytes, newer_package: newerPackage }: ToApprove, contractsVersion: number) => {
  const { kind, sender } = bcs.TransactionData.parse(fromBase64(bytes)).V1!;
  return file === "sui-withdraw-coin" ? endsInTime(bytes) && evaluateWithdrawPolicy({ kind, sender }).allowed : evaluateAppTrade({ kind, side: sideOf(file), sender, contractsVersion, newerPackage, endsBy: LATEST_END }).allowed;
};

for (const [file, sample] of Object.entries(samples)) {
  test(`${file}: the saved file is what the server builds now, and our own check agrees with it`, () => {
    // Regenerate with APP_SAMPLES_WRITE=1 and give the app project the new files.
    assert.deepEqual(JSON.parse(readFileSync(new URL(`${file}.json`, FOLDER), "utf8")), sample);
    if (file === "sui-withdraw-usdc") return;
    for (const { name, to_approve } of sample.good) assert.equal(allowed(file, to_approve, sample.contracts_version), true, name);
    // Amounts, the coin and the fee payer are the phone's to check: it holds the screen and the person's price limit.
    const ours = new Set(file === "sui-withdraw-coin" ? ["program", "end"] : ["program", "recipient", "blast_fee", "extra", "end"]);
    for (const { name, check, to_approve } of sample.refuse) if (ours.has(check) && name !== AFTERMATH_FEE_AMOUNT) assert.equal(allowed(file, to_approve, sample.contracts_version), false, name);
    assert.equal(new Set([...sample.good, ...sample.refuse].map(({ to_approve }: { to_approve: ToApprove & { digest: string } }) => `${to_approve.digest} ${to_approve.newer_package?.used}`)).size, sample.good.length + sample.refuse.length);
  });
}

test("the fee split after an Aftermath step fits the largest one the phone accepts for the price limit on the screen", () => {
  const { screen, good, refuse } = samples["sui-buy-coin-aftermath"]!;
  const split = (bytes: string) => {
    const { inputs, commands } = bcs.TransactionData.parse(fromBase64(bytes)).V1!.kind.ProgrammableTransaction!;
    const at = commands.findIndex(({ TransferObjects: sent }) => sent);
    return BigInt(bcs.u64().fromBase64(inputs[commands[at - 1]!.SplitCoins!.amounts[0]!.Input!]!.Pure!.bytes));
  };
  const fits = (fee: bigint) => fee * 1_000_000n * BigInt(10_000 - screen.slippage_bps!) <= 3_000n * 10_000n * (BigInt(screen.receive.least_atoms) + fee) + 1_000_000n * 10_000n;
  assert.equal(fits(split(good[0]!.to_approve.bytes)), true);
  assert.equal(fits(split(refuse.find(({ name }) => name === AFTERMATH_FEE_AMOUNT)!.to_approve.bytes)), false);
});

test("a buy pays Blast's fee exactly once, a launch and every sale pay none", () => {
  const verdict = (file: string, change?: (kind: Kind) => void, side = sideOf(file)) => {
    const { kind, sender } = bcs.TransactionData.parse(fromBase64(samples[file]!.good[0]!.to_approve.bytes)).V1!;
    const { rest } = tradeEnd(kind, 1)!;
    change?.(rest);
    return evaluateAppTrade({ kind: { $kind: "ProgrammableTransaction", ProgrammableTransaction: rest }, side, sender, contractsVersion: 1 });
  };
  const feeAt = ({ commands }: Kind) => commands.findIndex(({ TransferObjects: sent }) => sent);
  const context = ({ commands }: Kind) => commands.find(({ MoveCall: call }) => call?.function === "new_swap_context_v3")!;

  const none = verdict("sui-buy-coin-aftermath", (kind) => { kind.commands[feeAt(kind)]!.TransferObjects!.address = kind.commands.at(-1)!.TransferObjects!.address; });
  assert.match(none.allowed ? "" : none.reason, /once, not 0 times/);
  const twoCoins = verdict("sui-buy-coin-aftermath", (kind) => { const sent = kind.commands[feeAt(kind)]!.TransferObjects!; sent.objects.push(sent.objects[0]!); });
  assert.match(twoCoins.allowed ? "" : twoCoins.reason, /once, not 2 times/);
  const twoSwaps = verdict("sui-buy-coin", (kind) => { kind.commands.push(context(kind)); });
  assert.match(twoSwaps.allowed ? "" : twoSwaps.reason, /once, not 2 times/);
  assert.equal(verdict("sui-buy-launch").allowed, true);
  for (const kind of ["coin", "coin-aftermath"]) {
    assert.equal(verdict(`sui-sell-${kind}`).allowed, true);
    assert.equal(verdict(`sui-sell-${kind}`, undefined, "buy").allowed, false, "a buy without the fee");
    assert.equal(verdict(`sui-buy-${kind}`, undefined, "sell").allowed, false, "a sale with a fee");
  }
});

test("a fee on a sale is refused for the fee, whatever the sale goes through", () => {
  const sales = Object.entries(samples).filter(([file]) => file.startsWith("sui-sell-"));
  assert.equal(sales.length, 12);
  for (const [file, { refuse, contracts_version: contractsVersion }] of sales) {
    const { bytes, newer_package: newerPackage }: ToApprove = refuse.find(({ name }) => name === FEE_ON_SALE)!.to_approve;
    const { kind, sender } = bcs.TransactionData.parse(fromBase64(bytes)).V1!;
    const verdict = evaluateAppTrade({ kind, side: "sell", sender, contractsVersion, newerPackage, endsBy: LATEST_END });
    assert.match(verdict.allowed ? "" : verdict.reason, /TransferObjects to an address that is not the sender/, file);
  }
});

test("a withdrawal's own bytes say which coin, how much and to whom; other bytes never read as the same one", async () => {
  const read = (bytes: string) => {
    const made = readWithdrawal(fromBase64(bytes));
    return made && { ...made, coinType: `sui:${made.coinType}` };
  };
  for (const file of ["sui-withdraw-coin", "sui-withdraw-usdc"]) {
    const { screen, good, refuse } = samples[file]!;
    const endMs = file === "sui-withdraw-usdc" ? null : LATEST_END - 30_000;
    const shown = { endMs, coinType: screen.receive.asset_id, atoms: BigInt(screen.receive.least_atoms), recipient: screen.receive.to };
    for (const { name, to_approve } of good) assert.deepEqual(read(to_approve.bytes), shown, `${file}: ${name}`);
    // Who sends, who pays the network fee and when it ends are not part of what a withdrawal sends.
    const apart = new Set(["sender", "chain", "expiry", "fee_payer"]);
    for (const { name, check, to_approve } of refuse) if (!apart.has(check)) assert.notDeepEqual(read(to_approve.bytes), shown, `${file}: ${name}`);
  }
  // USDC that lies in coin objects: split, turned into a balance, and the rest given back.
  const split = new Transaction();
  split.setSender(samples["sui-withdraw-usdc"]!.screen.wallets.sui);
  split.setGasPrice(1_000);
  split.setGasBudget(1_000_000);
  split.setGasPayment([{ objectId: "0x1", version: "1", digest: "11111111111111111111111111111111" }]);
  const to = `0x${"c4".repeat(32)}`;
  const coin = split.objectRef({ objectId: `0x${"d0".repeat(32)}`, version: "1", digest: "11111111111111111111111111111111" });
  const [part] = split.splitCoins(coin, [7]);
  const balance = split.moveCall({ target: "0x2::coin::into_balance", typeArguments: [USDC_COIN_TYPE], arguments: [part!] });
  split.moveCall({ target: "0x2::coin::send_funds", typeArguments: [USDC_COIN_TYPE], arguments: [coin, split.pure.address(samples["sui-withdraw-usdc"]!.screen.wallets.sui)] });
  split.moveCall({ target: "0x2::balance::send_funds", typeArguments: [USDC_COIN_TYPE], arguments: [balance, split.pure.address(to)] });
  assert.deepEqual(readWithdrawal(await split.build()), { coinType: USDC_COIN_TYPE, atoms: 7n, recipient: to, endMs: null });
  assert.equal(readWithdrawal(fromBase64(samples["sui-buy-coin"]!.good[0]!.to_approve.bytes)), null);
});

type Trade = Readonly<{ label: string; wallet: string; paid: string; received: string; commands: Kind["commands"]; pure(argument: Readonly<{ Input?: number }>): Uint8Array | null }>;
const typeOf = (assetId: string) => normalizeStructTag(assetId.replace(/^sui:/, ""));
const trades: readonly Trade[] = Object.entries(samples).filter(([file]) => /^sui-(buy|sell)-/.test(file)).flatMap(([file, { good, screen }]) => good.map(({ name, to_approve: { bytes } }) => {
  const { inputs, commands } = bcs.TransactionData.parse(fromBase64(bytes)).V1!.kind.ProgrammableTransaction!;
  const pure = ({ Input: at }: Readonly<{ Input?: number }>) => {
    const value = at === undefined ? undefined : inputs[at]?.Pure;
    return value ? fromBase64(value.bytes) : null;
  };
  return { label: `${file}: ${name}`, wallet: screen.wallets.sui, paid: typeOf(screen.pay.asset_id), received: typeOf(screen.receive.asset_id), commands, pure };
}));
const callsOf = ({ commands }: Trade) => commands.flatMap(({ MoveCall: call }, at) => (call ? [{ ...call, at, types: call.typeArguments.map((type) => (type.includes("::") ? normalizeStructTag(type) : type)) }] : []));

test("on its last use only the coin the person pays with may come back from an exchange", () => {
  const ALL = (1n << 64n) - 1n;
  let hops = 0;
  for (const trade of trades) {
    const last = new Map<string, bigint>();
    for (const hop of callsOf(trade).filter(({ module, function: name }) => name === "swap" && /^(cetus|bluefin)$/.test(module))) {
      const given = hop.arguments.map(trade.pure);
      const forward = given.find((value) => value?.length === 1)![0] === 1;
      last.set(hop.types[forward ? 0 : 1]!, BigInt(bcs.u64().parse(given.find((value) => value?.length === 8)!)));
    }
    for (const [coin, amount] of last) assert.equal(amount, coin === trade.paid ? ALL : ALL - 1n, `${trade.label}: ${coin}`);
    hops += [...last.keys()].filter((coin) => coin !== trade.paid).length;
  }
  assert.ok(hops > 0);
});

test("a buy on a curve that takes SUI proves that nothing came back, and gives the wallet only the bought coin", () => {
  const buys = trades.flatMap((trade) => {
    const calls = callsOf(trade);
    const buy = calls.find(({ function: name }) => name === "buy");
    return buy && calls.some(({ function: name }) => name === "new_swap_context_v3") ? [{ trade, calls, buy }] : [];
  });
  assert.ok(buys.length >= 6, `${buys.length} buys`);
  for (const { trade, calls, buy } of buys) {
    const proofs = calls.filter(({ function: name, types }) => name === "destroy_zero" && types[0] === normalizeStructTag("0x2::sui::SUI"));
    assert.equal(proofs.length, 1, trade.label);
    const [rest] = proofs[0]!.arguments;
    // What the curve returned beside the bought coin. Popular takes its amount from the payment, and leaves the rest there.
    const change = trade.label.startsWith("sui-buy-popular") ? isDeepStrictEqual(rest, buy.arguments[4]) : isDeepStrictEqual(rest!.NestedResult, [buy.at, 1]);
    assert.ok(proofs[0]!.at > buy.at && change, trade.label);
    const toWallet = trade.commands.flatMap(({ TransferObjects: sent }) => (sent && toHex(trade.pure(sent.address)!) === trade.wallet.slice(2) ? sent.objects : []));
    assert.deepEqual(toWallet.map(({ NestedResult: from }) => from), [[buy.at, 0]], trade.label);
    assert.equal(calls.some(({ function: name, types }) => name === "send_funds" && ![trade.paid, trade.received].includes(types[0]!)), false, trade.label);
  }
});
