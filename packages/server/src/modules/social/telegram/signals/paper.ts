import { bpsPercent } from "@blast/core/lib/bps.ts";
import { exactDecimal, exactText, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";

import type { Venues } from "../venues/index.ts";
import { createOrderReader, protectedMinimumOut } from "../venues/orders.ts";
import { eventSchema, ruleSchema } from "./schema.ts";
import type { Action, Condition, SignalJob } from "./types.ts";

export type PaperResult = { text: string; skipped: boolean };

type Providers = Pick<Venues, "preview" | "read" | "aftermath">;
type PaperAction = Exclude<Action, { kind: "notify" }>;
const maxAtoms = (1n << 64n) - 1n;
const fresh = (at: number) => Math.abs(Date.now() - at) <= 15_000;

// Share only public reads while pending. Every rule applies its own limits and freshness checks.
function shared<Args extends string[], T>(load: (...args: Args) => Promise<T>) {
  const pending = new Map<string, Promise<T>>();
  return (...args: Args) => {
    const key = JSON.stringify(args);
    const current = pending.get(key);
    if (current) return current;
    const task = load(...args).finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
  };
}

function atoms(text: string, scale: number) {
  const amount = text.length <= 32 && exactDecimal(text);
  if (!amount || !amount.n || amount.scale > scale) return null;
  const value = unitsAt(amount, scale, "floor");
  return value <= maxAtoms ? value : null;
}

// Prices are SUI per whole token. Intermediate ratios may exceed u64 at 38 decimal places.
// Round the required output UP once, after multiplying by the full input.
function priceFloor(action: PaperAction, condition: Condition, input: bigint, decimals: number) {
  const buy = action.kind === "paperBuy";
  const takeProfit = !buy && condition.kind === "above" ? condition.price : undefined;
  let floor = 0n;
  for (const text of [action.limitPrice, takeProfit]) {
    if (!text) continue;
    const price = exactDecimal(text)!;
    const token = 10n ** BigInt(decimals + price.scale);
    const sui = price.n * 1_000_000_000n;
    const numerator = input * (buy ? token : sui);
    const denominator = buy ? sui : token;
    const required = (numerator + denominator - 1n) / denominator;
    if (required > floor) floor = required;
  }
  return floor || undefined;
}

function prepare({ rule, tick, event }: SignalJob) {
  const { scope, condition, action } = rule;
  if (
    rule.state !== "active" ||
    action.kind === "notify" ||
    !ruleSchema.safeParse({ scope, condition, action }).success ||
    !Number.isInteger(tick) ||
    tick < 1 ||
    tick > action.count
  ) {
    return { text: "Simulation skipped · Invalid or inactive paper plan.", skipped: true };
  }
  const buy = action.kind === "paperBuy";
  const amount = exactText(exactDecimal(action.amount)!);
  const title =
    "Simulation · " +
    tick +
    "/" +
    action.count +
    (buy ? " · Buy " : " · Sell ") +
    amount +
    (buy ? " SUI" : amount === "1" ? " token" : " tokens");
  const skip = (reason: string): PaperResult => ({
    text: title + "\nSkipped · " + reason,
    skipped: true,
  });
  const launchId = scope.launchId ?? event?.launchId;
  if (!launchId || !scope.venues.includes("blast") || (event && event.venue !== "blast")) {
    return skip("No verified Blast route.");
  }
  if (
    (condition.kind === "timer") !== (event === null) ||
    (event && (!eventSchema.safeParse(event).success || event.launchId !== launchId))
  ) {
    return skip("Signal does not match the plan.");
  }
  const expired = () => event && tick === 1 && (!fresh(event.at) || event.at < rule.createdAt);
  if (expired()) return skip("Stale signal.");

  return { action, condition, amount, buy, title, skip, launchId, expired };
}

function checkMarket(
  { rule, event }: SignalJob,
  launchId: string,
  market: Awaited<ReturnType<Venues["read"]>>,
) {
  const { coinType, symbol, decimals } = market;
  if (
    market.launchId !== launchId ||
    coinType === SUI_COIN_TYPE ||
    symbol.length > 32 ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 10 ||
    !COIN_TYPE.test(coinType) ||
    !coinType.endsWith("::" + symbol) ||
    (rule.scope.symbol && rule.scope.symbol !== symbol) ||
    (event && (event.symbol !== symbol || (event.coinType && event.coinType !== coinType)))
  ) {
    return "Launch identity changed.";
  }
  if (market.lifecycle !== "Live") return "Blast curve is not live.";
  const stale =
    !fresh(Date.parse(market.asOf)) ||
    (event && BigInt(market.checkpoint) < BigInt(event.checkpoint));
  if (stale) return "Stale Blast quote.";

  return null;
}

export function createPaper(venues: Providers) {
  const preview = shared(venues.preview);
  const orders = createOrderReader({
    read: shared(venues.read),
    aftermath: shared(venues.aftermath),
  });

  async function comparison(
    market: Awaited<ReturnType<Venues["read"]>>,
    amount: string,
    slippageBps: number,
    floor?: bigint,
  ) {
    const route = await orders.quote({
      venue: "blast",
      launchId: market.launchId,
      coinType: market.coinType,
      amount,
      slippageBps,
      limitFloorAtoms: floor?.toString(),
    });
    if (route.status !== "quoted" || !route.meetsLimit) return "";
    const output = exactText({ n: BigInt(route.outputAtoms), scale: market.decimals });
    return "\nAftermath via Blast · " + output + " tokens";
  }

  return async function paper(job: SignalJob): Promise<PaperResult> {
    const plan = prepare(job);
    if ("skipped" in plan) return plan;
    const { action, condition, amount, buy, title, skip, launchId, expired } = plan;
    try {
      const { market, quote } = await preview(launchId, buy ? "buy" : "sell", amount);
      const issue = checkMarket(job, launchId, market);
      if (issue) return skip(issue);
      const { symbol, decimals } = market;
      if (!quote) return skip("No full-size Blast quote.");
      const inputScale = buy ? 9 : decimals;
      const scale = buy ? decimals : 9;
      const input = atoms(amount, inputScale);
      const output = atoms(quote.output, scale);
      if (!input || input !== atoms(quote.input, inputScale) || !output) {
        return skip("Dust, partial input or invalid precision.");
      }
      const floor = priceFloor(action, condition, input, decimals);
      if (floor && output < floor) return skip("Blast quote misses the price limit.");
      const minimum = protectedMinimumOut(output, action.slippageBps, floor);
      const format = (n: bigint) => exactText({ n, scale });

      const compare = buy ? await comparison(market, amount, action.slippageBps, floor) : "";
      if (expired() || !fresh(Date.parse(market.asOf))) return skip("Signal or quote expired.");
      return {
        skipped: false,
        text:
          title +
          " · " +
          symbol +
          "\nBlast · Quote " +
          format(output) +
          " · Minimum " +
          format(minimum) +
          (buy ? " tokens" : " SUI") +
          " · " +
          bpsPercent(action.slippageBps) +
          " slippage" +
          compare,
      };
    } catch {
      return skip("Fresh quote unavailable.");
    }
  };
}
