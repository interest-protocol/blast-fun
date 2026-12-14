import { exactDecimal, exactText, multiplyExact, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { parseRoutine } from "../routines/parse.ts";
import type { Action, Condition } from "./types.ts";

type Paper = Exclude<Action, { kind: "notify" }>;
type Order = { query: string; condition: Condition; action: Paper };
type Request = Order | { help: string };
type Schedule = Pick<Paper, "count" | "intervalMinutes">;
const once = { count: 1, intervalMinutes: 0 };
const examples = {
  help: [
    "Paper only. Include the amount, trigger, and max slippage.",
    "If CAT drops 10% in 5 minutes, buy 10 SUI every minute 6 times with 1% slippage",
    "Limit sell 10 CAT at 0.1 SUI with 0.5% slippage",
    "Take profit sell 10 CAT at 2x from 0.1 SUI with 1% slippage",
  ].join("\n\n"),
};

/** Match the whole instruction. Never turn an unsupported qualifier into a simpler trade. */
export function parseStrategy(raw: string): Request | null {
  const clean = raw
    .trim()
    .replace(/ +/g, " ")
    .replace(/^(?:please |could you |can you |\/)/i, "")
    .replace(/[?!]$/, "");
  const text = clean
    .replace(/^paper /i, "")
    .replace(/^(stop[ -]?loss|take[ -]?profit|liquidity exit) (?:on )?(?=[.\d])/i, "$1 sell ")
    .replace(/^sell (?=.+ at 2x\b)/i, "take profit sell ");
  const intent =
    /^(?:limit (?:buy|sell)|stop[ -]?loss|take[ -]?profit|liquidity exit|dca)\b/i.test(text) ||
    /^(?:if|when)\b.+\b(?:buy|sell|dca)\b/i.test(text) ||
    /^(?:buy|sell)\b.+\b(?:every|when|if|limit)\b/i.test(text);
  if (/^(?:take[ -]?profit|sell)\b.*\b2x\b/i.test(text) && !/ at 2x (?:from|on) /i.test(text)) {
    return {
      help: "Include how many tokens to sell and the entry price per token. Try “sell 10 CAT at 2x from 0.1 SUI with 1% slippage”.",
    };
  }
  if (!intent || (clean === text && parseRoutine(raw, false)?.kind === "dca")) {
    return null;
  }
  if (text.length > 768 || /[\r\n]/.test(text)) {
    return examples;
  }

  const suffix =
    /,? (?:with )?(?:max )?(?:([.\d]+)% (?:max )?slippage|slippage (?:of )?([.\d]+)%)$/i.exec(text);
  const slippage = suffix && percent(suffix[1] ?? suffix[2], 1000);
  if (!suffix || !slippage) {
    return {
      help: "What maximum slippage should I use? Add “with 1% slippage” to the full paper plan. Choose 0.01% to 10%.",
    };
  }
  const plan = text.slice(0, suffix.index);
  return limit(plan, slippage) ?? exit(plan, slippage) ?? triggered(plan, slippage) ?? examples;
}

function asset(value: string) {
  if (SUI_OBJECT_ID_PATTERN.test(value) || COIN_TYPE.test(value)) {
    return value;
  }
  const symbol = value.replace(/^\$/, "");
  return /^[a-z][a-z0-9_]{0,31}$/i.test(symbol) &&
    !/^(?:sui|usdc|usdt|usd|it|this|that|all|any|more|half|them)$/i.test(symbol)
    ? symbol
    : null;
}

function decimal(text: string) {
  if (text.length > 32) {
    return null;
  }
  const value = exactDecimal(text.startsWith(".") ? "0" + text : text);
  return value?.n ? value : null;
}

function percent(text: string, maximum = 10_000) {
  const value = decimal(text);
  if (!value || value.scale > 2) {
    return null;
  }
  const bps = unitsAt(value, 2, "floor");
  return bps <= BigInt(maximum) ? Number(bps) : null;
}

function time(value: string, unit: string) {
  const scale = { m: 1, h: 60, d: 1440, w: 10080 }[unit[0].toLowerCase()];
  return Number(value) * (scale ?? 0);
}

function change(
  direction: string,
  magnitude: string,
  duration: string,
  unit: string,
): Condition | null {
  const bps = percent(magnitude);
  const minutes = time(duration, unit);
  if (!bps || minutes < 1 || minutes > 60) {
    return null;
  }
  const kind = /^liquidity/i.test(direction)
    ? "liquidityDrop"
    : /^(?:rise|gain|up)/i.test(direction)
      ? "rise"
      : "drop";
  return { kind, bps, minutes };
}

function limit(text: string, slippageBps: number): Order | null {
  const match = /^limit (buy|sell) ([.\d]+) (sui (?:of )?)?(\S+) at ([.\d]+) sui$/i.exec(text);
  if (!match) {
    return null;
  }
  const buy = match[1].toLowerCase() === "buy";
  const amount = decimal(match[2]);
  const query = asset(match[4]);
  const price = decimal(match[5]);
  if (buy !== Boolean(match[3]) || !query || !amount || !price) {
    return null;
  }
  return {
    query,
    condition: { kind: buy ? "below" : "above", price: exactText(price) },
    action: {
      kind: buy ? "paperBuy" : "paperSell",
      amount: exactText(amount),
      slippageBps,
      ...once,
      limitPrice: exactText(price),
    },
  };
}

function exit(text: string, slippageBps: number): Order | null {
  const match =
    /^(?:(stop[ -]?loss|take[ -]?profit|liquidity exit) )?sell ([.\d]+) (\S+) (.+)$/i.exec(text);
  if (!match) {
    return null;
  }
  const name = match[1]?.replace(/[ -]/g, "").toLowerCase();
  const amount = decimal(match[2]);
  const query = asset(match[3]);
  const condition = exitTrigger(name, match[4]);
  if (!amount || !query || !condition) {
    return null;
  }
  return {
    query,
    condition,
    action: { kind: "paperSell", amount: exactText(amount), slippageBps, ...once },
  };
}

function exitTrigger(name: string | undefined, clause: string): Condition | null {
  const at = /^at ([.\d]+) sui$/i.exec(clause);
  if (at && (name === "stoploss" || name === "takeprofit")) {
    const price = decimal(at[1]);
    return price && { kind: name === "stoploss" ? "below" : "above", price: exactText(price) };
  }
  const multiple = /^at 2x (?:from|on) (?:a )?(?:basis (?:of )?)?([.\d]+) sui$/i.exec(clause);
  if (multiple && name === "takeprofit") {
    const basis = decimal(multiple[1]);
    return basis && { kind: "above", price: exactText(multiplyExact(basis, { n: 2n, scale: 0 })) };
  }
  const move =
    /^(?:if|when) (down|up|drops?|falls?|rises?|liquidity (?:drops?|falls?)) ([.\d]+)% (?:in|over|within) (\d{1,2}) ?(minutes?|hours?|m|h)$/i.exec(
      clause,
    );
  if (!move) {
    return null;
  }
  const condition = change(move[1], move[2], move[3], move[4]);
  if (name === "stoploss" && condition?.kind !== "drop") {
    return null;
  }
  if (name === "takeprofit" && condition?.kind !== "rise") {
    return null;
  }
  if (name === "liquidityexit" && condition?.kind !== "liquidityDrop") {
    return null;
  }
  return condition;
}

function triggered(text: string, slippageBps: number): Order | null {
  const when =
    /^(?:if|when) (\S+) (drops?|falls?|rises?|gains?|liquidity (?:drops?|falls?)) ([.\d]+)% (?:in|over|within) (\d{1,2}) ?(minutes?|hours?|m|h),? /i.exec(
      text,
    );
  if (!when) {
    return purchase(text, slippageBps);
  }
  const condition = change(when[2], when[3], when[4], when[5]);
  const query = asset(when[1]);
  if (!condition || !query) {
    return null;
  }
  const command = text.slice(when[0].length);
  const sell = /^sell ([.\d]+) (\S+)$/i.exec(command);
  if (!sell) {
    return purchase(command, slippageBps, { query, condition });
  }
  const amount = decimal(sell[1]);
  if (!amount || query !== asset(sell[2])) {
    return null;
  }
  return {
    query,
    condition,
    action: { kind: "paperSell", amount: exactText(amount), slippageBps, ...once },
  };
}

function purchase(
  text: string,
  slippageBps: number,
  trigger?: Pick<Order, "query" | "condition">,
): Order | null {
  const buy =
    /^(?:buy|dca) ([.\d]+) sui(?: (?:of |in |worth of )?(?!every\b)(\S+))?(?: every (?:(\d{1,5}) )?(minutes?|hours?|days?|weeks?|m|h|d|w) (?:for )?(\d{1,3}) (?:times|buys))?$/i.exec(
      text,
    );
  if (!buy) {
    return null;
  }
  const query = trigger?.query ?? asset(buy[2] ?? "");
  const amount = decimal(buy[1]);
  if (!query || !amount || (buy[2] && query !== asset(buy[2]))) {
    return null;
  }
  const schedule = buy[4]
    ? cadence(buy[3] ?? "1", buy[4], buy[5])
    : trigger && /^buy /i.test(text)
      ? once
      : null;
  if (!schedule) {
    return null;
  }
  return {
    query,
    condition: trigger?.condition ?? { kind: "timer" },
    action: { kind: "paperBuy", amount: exactText(amount), slippageBps, ...schedule },
  };
}

function cadence(duration: string, unit: string, repeats: string): Schedule | null {
  const intervalMinutes = time(duration, unit);
  const count = Number(repeats);
  return intervalMinutes >= 1 && intervalMinutes <= 43200 && count >= 2 && count <= 100
    ? { count, intervalMinutes }
    : null;
}
