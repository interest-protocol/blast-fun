import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import {
  limitRequest,
  dcaRequest,
  limitProblem,
  dcaProblem,
  capAt,
} from "../../apps/web/src/components/launchpad/trade/orders/order-math.ts";
import {
  SUI_TYPE,
  isRegistered,
  limitOrderKind,
  dcaOrderKind,
  unexpectedCommand,
} from "../../apps/web/src/components/launchpad/trade/orders/aftermath-orders.ts";
import { orderFee } from "../../apps/web/src/components/launchpad/trade/orders/order-fee.ts";
import { readFileSync } from "node:fs";

import assert from "node:assert/strict";
const client = new SuiGrpcClient({ network: "mainnet", baseUrl: "https://fullnode.mainnet.sui.io:443" });
const batch = JSON.parse(readFileSync(0, "utf8"));
if (process.argv.includes("--metadata-only")) {
  for (const { coinType, decimals } of batch) {
    const { response } = await client.stateService.getCoinInfo({ coinType });
    assert.equal(response.metadata.decimals, decimals, "Wrong token decimals");
  }
  process.exit(0);
}
let example;
const suiPriceObject = "0x89b2add829cb6fcd017153fff428bc9faec4d06d643ecfc435af5b55a9e987f0";
const byId = async (objectId) => (await client.core.getObject({ objectId, include: { json: true } })).object;
const spot = (await byId(suiPriceObject)).json.price_info.price_feed.price;
const quoteUsd = Number(spot.price.magnitude) / 1e8;
assert(quoteUsd > 0);
console.log("SUI/USD", quoteUsd);
// Public examples supply only a sender for simulation. No wallet session or signing key.
for (const [coin, rows] of batch) {
  const { symbol: sym, coinType, decimals } = coin;
  const pool = await byId(coin.poolKey.slice(6));
  const { response: info } = await client.stateService.getCoinInfo({ coinType });
  const bal = async (owner, coinType) => BigInt((await client.core.getBalance({ owner, coinType })).balance.balance);
  const zero = await bal("0x" + "0".repeat(64), coinType);
  assert(!pool.json.is_pause && BigInt(pool.json.liquidity) > 0n && info.metadata.decimals === decimals);
  const supply = Number(BigInt(info.treasury.totalSupply) - zero) / 10 ** decimals;
  const quotePerToken = (Number(pool.json.current_sqrt_price) / 2 ** 64) ** 2 * 10 ** (decimals - 9);
  const cap = supply * quotePerToken * quoteUsd;
  const m = {
    symbol: sym,
    coinType,
    decimals,
    quoteType: SUI_TYPE,
    quoteSymbol: "SUI",
    quoteDecimals: 9,
    quotePerToken,
    quoteUsd,
    cap,
  };
  console.log(sym, { supply, cap, quotePerToken });
  const holders = [
    ...new Set(
      rows
        .reverse()
        .filter((t) => t.side === "buy")
        .map((t) => t.trader),
    ),
  ];
  const budget = BigInt(Math.ceil((7 / (quotePerToken * quoteUsd)) * 10 ** decimals));
  let buy, sell;
  if (example) buy = example;
  for (const owner of holders.slice(0, 30)) {
    const sui = await bal(owner, SUI_TYPE);
    const canBuy = sui > 15150000000n && !buy;
    const canSell = sui > 150000000n && !sell && (await bal(owner, coinType)) >= budget;
    if ((canBuy || canSell) && (await isRegistered(owner))) {
      if (canBuy) buy = example = { owner, sui };
      if (canSell) sell = { owner, sui };
    }
    if (buy && sell) break;
  }
  for (const side of ["buy", "sell"]) {
    const account = side === "buy" ? buy : sell;
    assert(account, sym + " " + side + " lacks a public simulation example");
    const { owner, sui } = account;
    const reg = await isRegistered(owner);
    console.log(sym, side, "registered", reg);
    assert(reg);

    const amount = side === "buy" ? 15000000000n : budget;
    const l = { side, amount, target: cap * (side === "buy" ? 0.9 : 1.1), stop: null, expiryMs: 86400000 };
    const d = { side, amount, trades: 2, everyMs: 3600000, limit: null };
    assert.equal(limitProblem(m, l, amount, sui), null);
    assert.equal(dcaProblem(m, d, amount, sui), null);
    const fee = orderFee();
    const req = limitRequest(m, l, owner, fee);
    assert(Math.abs(capAt(m, side, req.outputToInputExchangeRate) - l.target) < 1e-6);
    for (const kind of ["limit", "dca"]) {
      const tx = Transaction.fromKind(
        await (kind === "limit" ? limitOrderKind(req) : dcaOrderKind(dcaRequest(m, d, owner, fee))),
      );
      const cmds = tx.getData().commands;
      assert.equal(unexpectedCommand(kind, cmds), null);
      const order = cmds.find((c) => c.MoveCall?.module === "order")?.MoveCall;
      assert(order && order.typeArguments.some((t) => t === coinType));
      tx.setSender(owner);
      const bytes = await tx.build({ client });
      const result = await client.core.simulateTransaction({
        transaction: bytes,
        include: { effects: true, events: true },
      });
      assert.equal(result.$kind, "Transaction");
      assert.equal(result.Transaction.status.success, true);
      assert(result.Transaction.events.length > 0);
      console.log(sym, side, kind, order.function, "simulated", result.Transaction.events.length);
    }
  }
}
