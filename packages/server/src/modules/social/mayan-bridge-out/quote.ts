import {
  checkSdkVersionSupport,
  generateFetchQuoteUrlAndBody,
  type Quote,
  type QuoteOptions,
} from "@mayanfinance/swap-sdk";
import { z } from "zod";

import { mayanBridgeOutput } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";
import {
  checkMayanBridgeOutQuote,
  MAYAN_BRIDGE_OUT_INPUTS,
  staysWithinBridgeOutApproval,
  type MayanBridgeOutApproval,
  type MayanBridgeOutQuote,
  type MayanBridgeOutQuoteRequest,
} from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";

// Blast's limit. The first reverse release validates only Fast MCTP.
const ROUTES: QuoteOptions = {
  fastMctp: true,
  mctp: false,
  swift: false,
  wormhole: false,
  shuttle: false,
  monoChain: false,
  blink: false,
  gasless: false,
};

const envelope = z.object({
  minimumSdkVersion: z.tuple([z.int().nonnegative(), z.int().nonnegative(), z.int().nonnegative()]),
  quotes: z.array(z.custom<Quote>((value: unknown) => typeof value === "object" && value !== null)),
});

export type MayanBridgeOutQuoteResult =
  | Readonly<{ kind: "quoted"; quote: Quote; facts: MayanBridgeOutQuote }>
  | Readonly<{ kind: "rate_changed"; quote: Quote; facts: MayanBridgeOutQuote }>
  | Readonly<{ kind: "no_route" }>
  | Readonly<{ kind: "unavailable" }>;

/** Reprice once for an approved send. Both addresses come from the verified request. */
export async function quoteMayanBridgeOut(
  ask: MayanBridgeOutQuoteRequest,
  transfer: Readonly<{ sender: string; recipient: string; approval?: MayanBridgeOutApproval }>,
  options: Readonly<{ signal?: AbortSignal; fetch?: typeof fetch; now?: () => number }> = {},
): Promise<MayanBridgeOutQuoteResult> {
  const { url, body } = generateFetchQuoteUrlAndBody({
    fromChain: "sui",
    toChain: ask.chain,
    fromToken: MAYAN_BRIDGE_OUT_INPUTS[ask.from].contract,
    toToken: mayanBridgeOutput(ask.chain, ask.to).contract,
    amountIn64: ask.amountIn64,
    slippageBps: "auto",
    gasDrop: 0,
    swapperAddress: transfer.sender,
    destinationAddress: transfer.recipient,
  }, ROUTES);
  const timeout = AbortSignal.timeout(8_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  try {
    const response = await (options.fetch ?? fetch)(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      redirect: "error",
      signal,
    });
    if (!response.ok) return { kind: "unavailable" };
    const parsed = envelope.safeParse(await response.json());
    if (!parsed.success || !checkSdkVersionSupport(parsed.data.minimumSdkVersion)) return { kind: "unavailable" };
    if (parsed.data.quotes.length === 0) return { kind: "no_route" };
    const now = (options.now ?? Date.now)();
    for (const quote of parsed.data.quotes) {
      const facts = checkMayanBridgeOutQuote(quote, ask, now);
      if (!facts) continue;
      return transfer.approval && !staysWithinBridgeOutApproval(facts, transfer.approval)
        ? { kind: "rate_changed", quote, facts }
        : { kind: "quoted", quote, facts };
    }
    return { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}
