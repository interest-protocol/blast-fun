import {
  checkSdkVersionSupport,
  generateFetchQuoteUrlAndBody,
  type Quote,
  type QuoteOptions,
  type QuoteParams,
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
  | Readonly<{ kind: "rate_changed"; facts: MayanBridgeOutQuote }>
  | Readonly<{ kind: "no_route" }>
  | Readonly<{ kind: "unavailable" }>;

/** Fast MCTP quotes for one transfer in either direction, as Mayan answers them: the caller checks every field it uses. */
export async function askMayanFastMctp(
  params: QuoteParams,
  options: Readonly<{ signal?: AbortSignal; fetch?: typeof fetch }> = {},
): Promise<Readonly<{ kind: "quotes"; quotes: readonly [Quote, ...Quote[]] }> | Readonly<{ kind: "no_route" }> | Readonly<{ kind: "unavailable" }>> {
  const { url, body } = generateFetchQuoteUrlAndBody(params, ROUTES);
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
    const [first, ...rest] = parsed.data.quotes;
    return first ? { kind: "quotes", quotes: [first, ...rest] } : { kind: "no_route" };
  } catch {
    return { kind: "unavailable" };
  }
}

/** Reprice once for an approved send. Both addresses come from the verified request. */
export async function quoteMayanBridgeOut(
  ask: MayanBridgeOutQuoteRequest,
  transfer: Readonly<{ sender: string; recipient: string; approval?: MayanBridgeOutApproval }>,
  options: Readonly<{ signal?: AbortSignal; fetch?: typeof fetch; now?: () => number }> = {},
): Promise<MayanBridgeOutQuoteResult> {
  const answer = await askMayanFastMctp({
    fromChain: "sui",
    toChain: ask.chain,
    fromToken: MAYAN_BRIDGE_OUT_INPUTS[ask.from].contract,
    toToken: mayanBridgeOutput(ask.chain, ask.to).contract,
    amountIn64: ask.amountIn64,
    slippageBps: "auto",
    gasDrop: 0,
    swapperAddress: transfer.sender,
    destinationAddress: transfer.recipient,
  }, options);
  if (answer.kind !== "quotes") return answer;
  const now = (options.now ?? Date.now)();
  for (const quote of answer.quotes) {
    const facts = checkMayanBridgeOutQuote(quote, ask, now);
    if (!facts) continue;
    return transfer.approval && !staysWithinBridgeOutApproval(facts, transfer.approval)
      ? { kind: "rate_changed", facts }
      : { kind: "quoted", quote, facts };
  }
  return { kind: "unavailable" };
}
