import { quoteEthLeg, supportsLaunch, type EthLeg } from "./near.ts";
import { nextStep, type CampaignSnapshot } from "./plan.ts";

export type Watch = Readonly<{
  // Read the approved binding, worker, price floor and delivery evidence together.
  read: (signal: AbortSignal) => Promise<CampaignSnapshot & { eth: EthLeg }>;
}>;

export async function inspectMarket(watch: Watch, signal: AbortSignal, options?: Parameters<typeof quoteEthLeg>[3]) {
  signal.throwIfAborted();
  const snapshot = await watch.read(signal);
  signal.throwIfAborted();
  const step = nextStep(snapshot);
  if (step === "complete" || step === "wait" || step === "halt") return { step };
  if (!supportsLaunch(snapshot.binding, snapshot.eth)) return { step: "halt" as const };
  if (step !== "bridge-eth") return { step };
  const quote = await quoteEthLeg(snapshot.binding, snapshot.eth, signal, options);
  return { step, quote };
}
