import type { z } from "zod";
import type { proposal } from "../agent-model.ts";

export type Plan =
  | { kind: "launches" | "help" | "balance" | "alerts" | "orders" | "status" }
  | { kind: "coin"; query: string }
  | { kind: "buy" | "sell"; query: string; amount: string }
  | { kind: "clarify"; question: string };

export const clarify = (
  question = "Which coin or action do you mean? Try “show recent launches”.",
): Plan => ({ kind: "clarify", question });
const tradeQuestion = "Which coin and amount? Try “buy 0.1 SUI of $ABC” or “sell 50 $ABC”.";
export const ticker = /^[a-z][a-z0-9_]{0,31}$/i;
const reference = /^(?:it|this|that|this coin|that coin|this token|that token)$/i;

function resolveQuery(term: string, query: string, lastCoin: string | null) {
  if (reference.test(term)) return query === "@" ? lastCoin : null;
  const symbol = term.replace(/^\$/, "");
  if (!ticker.test(symbol) || /^(?:sui|usd|usdc|usdt)$/i.test(symbol)) return null;
  if (
    !term.startsWith("$") &&
    (/^(?:all|some|more|half|worth|tokens?|coins?|anything|nothing|of|for|in|with|on|to|please|now|me|them|one|whatever)$/i.test(
      symbol,
    ) ||
      /^(?:buy|sell|help|price|launches|latest|balance|orders|status|alerts|wallet|trade|preview|swap|confirm)$/i.test(
        symbol,
      ))
  )
    return null;
  return symbol.toLowerCase() === query.toLowerCase() ? symbol : null;
}

// Only enroll symbols that can be used unambiguously in a direct swap.
export function supportsDirectSwap(symbol: string) {
  return ticker.test(symbol) && resolveQuery(symbol, symbol, null) === symbol;
}

// A trade preview must have a single unambiguous side, asset, unit and amount.
// Parse the original words independently of the model, including all qualifiers.
function trade(text: string, candidate: z.infer<typeof proposal>, lastCoin: string | null): Plan {
  const request = text
    .replace(/^(?:please |can you |could you |i want to |i['’]d like to )/i, "")
    .replace(/^preview (?:a )?/i, "")
    .replace(/(?: please)?[.!?]?$/i, "");
  const buy = /^buy ([.\d]+) sui (?:of |worth of |in |for |on )?(.+)$/i.exec(request);
  const spend = /^buy (?:of )?(.+) (?:with|using|for) ([.\d]+) sui$/i.exec(request);
  const sell = /^sell ([.\d]+) (?:of )?(.+)$/i.exec(request);
  const amount = buy?.[1] ?? spend?.[2] ?? sell?.[1];
  const term = buy?.[2] ?? spend?.[1] ?? sell?.[2];
  const kind = sell ? "sell" : "buy";
  const query = term && resolveQuery(term, candidate.query, lastCoin);
  if (
    !query ||
    !amount ||
    kind !== candidate.kind ||
    amount !== candidate.amount ||
    !/^(?:0|[1-9]\d{0,19})?(?:\.\d{1,10})?$/.test(amount) ||
    !/[1-9]/.test(amount) ||
    (kind === "buy" && (amount.split(".")[1]?.length ?? 0) > 9)
  ) {
    return clarify(tradeQuestion);
  }
  return { kind, query, amount };
}

export function grounded(
  text: string,
  candidate: z.infer<typeof proposal>,
  lastCoin: string | null,
): Plan {
  const { kind, query, amount } = candidate;
  if (kind === "clarify") {
    return /\b(?:buy|sell)\b/i.test(text) ? clarify(tradeQuestion) : clarify();
  }
  if (kind === "buy" || kind === "sell") return trade(text, candidate, lastCoin);
  if (amount || /\b(?:buy|sell|send|transfer|sign|approve|confirm|execute|withdraw)\b/i.test(text))
    return clarify();
  if (kind === "coin") {
    const term = text
      .replace(/[?! .]+$/, "")
      .replace(
        /^(?:please )?(?:what['’]s |what is |how much is |show (?:me )?|tell me about |check |find |look up |how is )?/i,
        "",
      )
      .replace(/^(?:the )?(?:price (?:of |for )?|coin |ticker )?/i, "")
      .replace(/(?: price| doing| please| today| now)$/i, "");
    const resolved = resolveQuery(term, query, lastCoin);
    return resolved ? { kind, query: resolved } : clarify("Which ticker should I look up?");
  }
  if (query) return clarify();
  const evidence = {
    launches: /\b(?:launches|launching|launched|new|latest|recent|trending|hot)\b/i,
    help: /\b(?:help|how|commands|hi|hello|hey|what can you do)\b/i,
    balance: /\b(?:balance|funds|holdings|portfolio|sui|wallet)\b/i,
    orders: /\b(?:orders?|trades?|history|transactions?)\b/i,
    alerts: /\b(?:alerts?|notifications?|notify)\b/i,
    status: /\b(?:status|access|trial|plan|subscription|connected|linked|membership)\b/i,
  };
  return evidence[kind].test(text) ? { kind } : clarify();
}
