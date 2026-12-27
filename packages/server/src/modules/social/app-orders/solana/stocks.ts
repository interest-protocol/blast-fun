import { z } from "zod";

import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import type { SolanaMint } from "./accounts.ts";
import { TOKEN_2022 } from "./programs.ts";

// The issuer's own public list, https://docs.xstocks.fi/developers/quickstart. It needs no key.
const ASSETS = "https://api.xstocks.fi/api/v2/public/assets/";
const TIMEOUT_MS = 3_000;
const MAX_ANSWER_BYTES = 256 * 1024;
/** How long one answer serves everybody. Ours. */
const FRESH_MS = 15_000;
/** The issuer asks for 15 minutes of rest on both sides of a split or dividend. */
const CHANGE_REST_MS = 900_000;

const decimal = z.string().regex(/^\d+(?:\.\d+)?$/);
const nameState = z.object({ symbol: z.string().regex(/^[A-Za-z0-9.]{1,24}$/) });
const scaleState = z.object({ multiplier: decimal, newMultiplier: decimal, newMultiplierEffectiveTimestamp: z.int() });
const pauseState = z.object({ paused: z.boolean() });
const asset = z.object({
  symbol: z.string(), isTradingHalted: z.boolean(),
  trading: z.object({ openNow: z.boolean(), isTradingHalted: z.boolean().optional() }).nullish(),
  deployments: z.array(z.object({ network: z.string(), address: z.string() })),
});

/** `multiplier`: how many shares one coin counts for. `pausedUntilMs`: when the rest around a change of it ends. */
export type XStock = Readonly<{ symbol: string; multiplier: string; isHalted: boolean; pausedUntilMs: number | null; isMarketOpen: boolean }>;

/** What the coin says about itself. A coin without a share count is not a stock of this issuer. */
export function stockClaim(mint: SolanaMint, now: number) {
  const symbol = nameState.safeParse(mint.extensions.get("tokenMetadata")).data?.symbol;
  const scale = scaleState.safeParse(mint.extensions.get("scaledUiAmountConfig")).data;
  if (mint.program !== TOKEN_2022 || !symbol || !scale) return null;
  const at = scale.newMultiplierEffectiveTimestamp * 1000;
  const isResting = scale.newMultiplier !== scale.multiplier && Math.abs(now - at) <= CHANGE_REST_MS;
  return {
    symbol,
    multiplier: now >= at ? scale.newMultiplier : scale.multiplier,
    pausedUntilMs: isResting ? at + CHANGE_REST_MS : null,
    isPaused: pauseState.safeParse(mint.extensions.get("pausableConfig")).data?.paused === true,
  };
}

/** Null for a coin that the issuer does not name as its own. Throws when the issuer does not answer. */
export type ReadStock = (address: string, mint: SolanaMint) => Promise<XStock | null>;

export function createStocks(transport: typeof fetch = fetch, now: () => number = Date.now): ReadStock {
  const answers = new Map<string, Readonly<{ at: number; answer: Promise<z.infer<typeof asset> | null> }>>();

  async function ask(symbol: string) {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const response = await transport(ASSETS + encodeURIComponent(symbol), { redirect: "error", cache: "no-store", signal });
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const text = response.ok ? await readBoundedText(response, MAX_ANSWER_BYTES, { signal }) : null;
    if (!text) throw new Error("The stock issuer did not answer.");
    return asset.parse(JSON.parse(text));
  }

  function shared(symbol: string) {
    const known = answers.get(symbol);
    if (known && now() - known.at < FRESH_MS) return known.answer;
    for (const [old, { at }] of answers) if (now() - at >= FRESH_MS) answers.delete(old);
    const answer = ask(symbol);
    answers.set(symbol, { at: now(), answer });
    answer.catch(() => answers.delete(symbol));
    return answer;
  }

  return async (address, mint) => {
    const claim = stockClaim(mint, now());
    if (!claim) return null;
    const found = await shared(claim.symbol);
    const isTheirs = found?.symbol === claim.symbol
      && found.deployments.some((at) => at.network === "Solana" && at.address.replace(/^svm:/, "") === address);
    if (!found || !isTheirs) return null;
    return {
      symbol: claim.symbol, multiplier: claim.multiplier, pausedUntilMs: claim.pausedUntilMs,
      isHalted: found.isTradingHalted || found.trading?.isTradingHalted === true || claim.isPaused,
      isMarketOpen: found.trading?.openNow === true,
    };
  };
}
