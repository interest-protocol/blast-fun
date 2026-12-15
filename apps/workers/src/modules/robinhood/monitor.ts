import { nextStep, type CampaignSnapshot } from "./plan.ts";
import { evaluate, type Costs, type Quote } from "./quotes.ts";

type Book = Readonly<{
  sui: Quote;
  robinhood: Quote;
  toSui: Costs;
  toRobinhood: Costs;
}>;

export type Watch = Readonly<{
  coin: string;
  read: (signal: AbortSignal) => Promise<CampaignSnapshot>;
  quotes: (signal: AbortSignal) => Promise<Book>;
  maxAgeMs: number;
}>;

/** One dry run per poll. This boundary cannot sign, send transactions or reserve inventory. */
export async function inspectMarket(watch: Watch, signal: AbortSignal, clock = Date.now) {
  signal.throwIfAborted();
  const step = nextStep(await watch.read(signal));
  signal.throwIfAborted();
  if (step !== "monitor") return { step };
  const { sui, robinhood, toSui, toRobinhood } = await watch.quotes(signal);
  signal.throwIfAborted();
  if (sui.market !== "sui" || robinhood.market !== "robinhood" ||
      watch.coin !== sui.coin || watch.coin !== robinhood.coin) return { step: "halt" as const };
  const now = clock();
  return {
    step,
    buyOnSui: evaluate(sui, robinhood, toRobinhood, now, watch.maxAgeMs),
    buyOnRobinhood: evaluate(robinhood, sui, toSui, now, watch.maxAgeMs),
  };
}
