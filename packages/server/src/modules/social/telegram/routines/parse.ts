import { exactDecimal, exactText, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

export type Request =
  | { kind: "watch"; query: string }
  | { kind: "unwatch"; query: string }
  | { kind: "watchlist"; page: number }
  | { kind: "list" }
  | { kind: "help" }
  | { kind: "dca"; query: string; amount: string; intervalMinutes: number }
  | { kind: "price"; query: string; direction: "above" | "below"; price: string }
  | { kind: "approve"; id: string }
  | { kind: "cancel"; id: string }
  | { kind: "preview"; id: string };

export const encodeId = (id: string) => Buffer.from(id.slice(2), "hex").toString("base64url");
const help = { kind: "help" } as const;

function callback(text: string): Request | null {
  if (!text.startsWith("r:")) return null;
  if (text === "r:list") return { kind: "list" };
  const page = /^r:watchlist(?::([0-2]))?$/.exec(text);
  if (page) return { kind: "watchlist", page: Number(page[1] ?? 0) };
  const coin = /^r:(watch|unwatch):([a-zA-Z0-9_-]{43})$/.exec(text);
  if (coin) {
    const query = "0x" + Buffer.from(coin[2], "base64url").toString("hex");
    if (encodeId(query) !== coin[2]) return help;
    return { kind: coin[1] === "watch" ? "watch" : "unwatch", query };
  }
  const action = /^r:(approve|cancel|preview):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(
    text,
  );
  if (!action) return help;
  return {
    kind: action[1] === "approve" || action[1] === "cancel" ? action[1] : "preview",
    id: action[2],
  };
}

function asset(value: string) {
  if (SUI_OBJECT_ID_PATTERN.test(value) || COIN_TYPE.test(value)) return value;
  const symbol = value.replace(/^\$/, "");
  return /^[a-z][a-z0-9_]{0,31}$/i.test(symbol) &&
    !/^(?:sui|usdc|usdt|usd|it|this|that|all)$/i.test(symbol)
    ? symbol
    : null;
}

function positive(value: string) {
  const parsed = exactDecimal(value.startsWith(".") ? "0" + value : value);
  return parsed?.n ? parsed : null;
}

function dca(text: string): Request {
  const buy =
    /^(?:buy|dca) ([.\d]{1,30}) sui (?:of |in |worth of )?(\S+) every (?:(\d{1,5}) )?(minutes?|hours?|days?|weeks?)$/i.exec(
      text,
    );
  if (!buy) return help;
  const amount = positive(buy[1]);
  const query = asset(buy[2]);
  const scale = { m: 1, h: 60, d: 1440, w: 10080 }[buy[4][0].toLowerCase()] ?? 0;
  const intervalMinutes = Number(buy[3] ?? 1) * scale;
  if (
    !query ||
    !amount ||
    amount.scale > 9 ||
    unitsAt(amount, 9, "floor") >= 1n << 64n ||
    intervalMinutes < 5 ||
    intervalMinutes > 43200
  )
    return help;
  return { kind: "dca", query, amount: exactText(amount), intervalMinutes };
}

function priceAlert(text: string): Request {
  const match =
    /^(?:alert|notify|ping|tell)(?: me)?(?: when| if)? (\S+)(?: is| goes| drops| rises)? (above|below) ([.\d]{1,30}) sui$/i.exec(
      text,
    );
  if (!match) return help;
  const query = asset(match[1]);
  const price = positive(match[3]);
  if (!query || !price) return help;
  const direction = match[2].toLowerCase() === "above" ? "above" : "below";
  return { kind: "price", query, direction, price: exactText(price) };
}

export function parseRoutine(input: string, isCallback: boolean): Request | null {
  if (isCallback) return callback(input);
  const text = input
    .trim()
    .replace(/ +/g, " ")
    .replace(/^(?:please |can you |could you |\/)/i, "")
    .replace(/[?!]$/, "");
  if (text === "saved") return { kind: "watchlist", page: 0 };
  if (/^(?:(?:review|show|view|manage) )?(?:my )?watch ?list$/i.test(text))
    return { kind: "watchlist", page: 0 };
  if (
    /^(?:routines|plans|(?:review|show|view|manage) (?:my )?(?:alerts|plans|routines))$/i.test(text)
  )
    return { kind: "list" };
  const watch = /^(watch|unwatch) (\S+)$/i.exec(text);
  if (watch) {
    const query = asset(watch[2]);
    return query ? { kind: watch[1].toLowerCase() === "watch" ? "watch" : "unwatch", query } : help;
  }
  if (/^(?:watch|unwatch)\b/i.test(text)) return help;
  if (/^dca\b/i.test(text) || /^buy\b.*\bevery\b/i.test(text)) return dca(text);
  if (/^alert\b/i.test(text) || /^(?:ping|tell|notify)\b.*\b(?:above|below)\b/i.test(text))
    return priceAlert(text);
  return null;
}
