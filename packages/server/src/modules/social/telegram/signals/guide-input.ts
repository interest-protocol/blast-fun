import { exactDecimal, exactText, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { encode } from "../chat/cards.ts";
import type { Market } from "../market.ts";
import type { Condition, Venue } from "./types.ts";

export const pads: Venue[] = ["blast", "suipump", "popular"];
export const padName: Record<Venue, string> = {
  blast: "Blast",
  suipump: "SuiPump",
  popular: "Popular",
};
export const padKey = (venues: Venue[]) =>
  pads
    .filter((v) => venues.includes(v))
    .map((v) => v[0])
    .join("") || "-";

const aliases = new Map<string, Venue>([
  ["blast", "blast"],
  ["blast.fun", "blast"],
  ["suipump", "suipump"],
  ["pump", "suipump"],
  ["popular", "popular"],
  ["popper", "popular"],
]);

export const signals = {
  new: { kind: "created" },
  open: { kind: "open" },
  bond: { kind: "bonded" },
  migrate: { kind: "migrated" },
  all: { kind: "everyTrade" },
  buy: { kind: "buy", minSui: "0" },
  sell: { kind: "sell", minSui: "0" },
  devbuy: { kind: "creatorBuy" },
  devsell: { kind: "creatorSell" },
  smart: { kind: "smartBuy" },
  up: { kind: "rise", bps: 1000, minutes: 5 },
  down: { kind: "drop", bps: 1000, minutes: 5 },
  liquidity: { kind: "liquidityDrop", bps: 2000, minutes: 10 },
  volume: { kind: "volume", minSui: "100", minutes: 10 },
  growth: { kind: "volumeRise", bps: 100, minutes: 5 },
  double: { kind: "volumeRise", bps: 10000, minutes: 5 },
  early: { kind: "buyers", count: 2, minSui: "100", minutes: 10 },
} satisfies Record<string, Condition>;

export function supported(venues: Venue[], kind: Condition["kind"]) {
  switch (kind) {
    case "open":
    case "volume":
    case "buyers":
    case "above":
    case "below":
    case "drop":
    case "rise":
      return venues.length === 1 && venues[0] === "blast";
    case "bonded":
    case "liquidityDrop":
      return !venues.includes("popular");
    default:
      return true;
  }
}

// Only exact coin watches have a current lifecycle. A launchpad watch
// remains eligible for events on future launches.
export function canStillTrigger(kind: Condition["kind"], lifecycle?: Market["lifecycle"]) {
  if (!lifecycle) return true;
  if (lifecycle === "Migrated" || kind === "created") return false;
  if (lifecycle === "MigrationReady") return kind === "migrated";
  return kind !== "open" || lifecycle === "OpeningRound";
}

type Target = { venues: Venue[] } | { query: string };
export type GuideAction =
  | { kind: "menu" | "list" | "examples" | "unsupported" }
  | { kind: "pads"; venues: Venue[] }
  | { kind: "view" | "pause" | "stop" | "resume" | "more"; id: string }
  | { kind: "select"; target: Target; condition?: Condition };

const examples = { kind: "examples" } as const;

function fromKey(key: string): Target | null {
  if (/^[\w-]{43}$/.test(key)) {
    const query = "0x" + Buffer.from(key, "base64url").toString("hex");
    return encode(query) === key ? { query } : null;
  }
  const venues = pads.filter((v) => key.includes(v[0]));
  return padKey(venues) === key ? { venues } : null;
}

function selection(target: Target, condition?: Condition): GuideAction {
  if (condition && "venues" in target && !supported(target.venues, condition.kind))
    return { kind: "unsupported" };
  if (condition?.kind === "created" && "query" in target) return examples;
  return { kind: "select", target, condition };
}

function fromButton(text: string): GuideAction | null {
  if (text === "r:watchlist" || text === "g:list") return { kind: "list" };
  if (text === "g:launch") return { kind: "pads", venues: [] };
  if (text === "g:examples") return examples;
  if (text === "g:menu") return { kind: "menu" };
  if (/^r:watch:/.test(text)) {
    const target = fromKey(text.slice(8));
    return target && "query" in target ? { kind: "select", target } : examples;
  }
  if (!text.startsWith("g:")) return null;
  const control =
    /^g:(view|pause|stop|resume|more):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(text);
  if (control)
    return { kind: control[1] as "view" | "pause" | "stop" | "resume" | "more", id: control[2] };
  return signalButton(text);
}

function signalButton(text: string): GuideAction {
  const button = /^g:([a-z]+):([\w-]{1,43})$/.exec(text);
  if (!button) return examples;
  const target = fromKey(button[2]);
  if (!target) return examples;
  if (button[1] === "pads" && "venues" in target) return { kind: "pads", venues: target.venues };
  if ("venues" in target && !target.venues.length) return examples;
  if (button[1] === "select") return { kind: "select", target };
  if (!Object.hasOwn(signals, button[1])) return examples;
  return selection(target, signals[button[1] as keyof typeof signals]);
}

function targetFor(text: string): Target | null {
  const name = text
    .replace(/^(?:new )?(?:launches|coins|tokens) on /i, "")
    .replace(/ (?:launches|pads)$/i, "");
  if (/^all(?: launchpads)?$/i.test(name)) return { venues: pads };
  const words = name
    .toLowerCase()
    .replace(/sui pump/g, "suipump")
    .replace(/, and /g, ",")
    .split(/\s*(?:,|\+|&|\/|\band\b)\s*/);
  const venues = words.map((word) => aliases.get(word));
  if (venues.every((v) => v !== undefined))
    return { venues: pads.filter((v) => venues.includes(v)) };
  if (COIN_TYPE.test(name) || SUI_OBJECT_ID_PATTERN.test(name)) return { query: name };
  if (
    !/^\$?[a-z][a-z0-9_]{0,31}$/i.test(name) ||
    /^(?:it|this|that|me|my|sui|usdc|usd|usdt)$/i.test(name)
  )
    return null;
  return { query: name.replace(/^\$/, "") };
}

function amount(text: string): string | null {
  const value = exactDecimal(text.startsWith(".") ? "0" + text : text);
  return value?.n ? exactText(value) : null;
}

function conditionFor(text: string): Condition | undefined {
  const terms: Record<string, Condition> = {
    buys: signals.buy,
    sells: signals.sell,
    opened: signals.open,
    "tracked wallets": signals.smart,
    "every trade": signals.all,
    "all trades": signals.all,
    "creator buys": signals.devbuy,
    "creator sells": signals.devsell,
    "smart buys": signals.smart,
    "smart money buys": signals.smart,
    bonded: signals.bond,
    migrated: signals.migrate,
    "new launches": signals.new,
  };
  if (Object.hasOwn(terms, text)) return terms[text];
  const custom = customTrade(text);
  if (custom) return custom;
  return threshold(text);
}
function threshold(text: string): Condition | undefined {
  const early =
    /^(\d{1,4}) (?:unique )?buyers (?:at|of at least) ([\d.]{1,20}) sui each (?:in |within )?(?:the )?first (\d{1,3}) ?(?:m|mins?|minutes?)$/.exec(
      text,
    );
  if (early) {
    const minSui = amount(early[2]);
    const count = Number(early[1]);
    const minutes = Number(early[3]);
    if (count && minSui && minutes && minutes <= 60)
      return { kind: "buyers", count, minSui, minutes };
  }
  const price = /^(?:price )?(above|below) ([\d.]{1,32}) sui$/.exec(text);
  if (price) {
    const value = amount(price[2]);
    if (value) return { kind: price[1] === "above" ? "above" : "below", price: value };
  }
  const volume =
    /^([\d.]{1,20}) sui volume in (?:the )?first (\d{1,3}) ?(?:m|mins?|minutes?)$/.exec(text);
  if (volume) {
    const minSui = amount(volume[1]);
    if (minSui && Number(volume[2]) && Number(volume[2]) <= 60)
      return { kind: "volume", minSui, minutes: Number(volume[2]) };
  }
}

export function parseGuide(raw: string, callback: boolean): GuideAction | null {
  if (callback) return fromButton(raw);
  const text = raw
    .trim()
    .replace(/ +/g, " ")
    .replace(/^(?:please |can you |could you |\/)/i, "")
    .replace(/[?!]$/, "");
  if (/^(?:(?:review|show|view|manage) )?(?:my )?(?:watch ?list|watches|signals)$/i.test(text))
    return { kind: "list" };
  if (/^(?:unwatch|(?:pause|stop|resume) (?:watch|watching|signals?))\b/i.test(text))
    return { kind: "list" };
  if (/^watch(?: (?:launch)?pads)?$/i.test(text)) return { kind: "menu" };
  if (!/^watch\b/i.test(text)) return null;
  const [, subject, phrase] = /^watch (.+?)(?: (?:for|when|if) (.+))?$/i.exec(text) ?? [];
  if (!subject || text.length > 480) return examples;
  const target = targetFor(subject);
  if (!target) return examples;
  const condition = phrase ? conditionFor(phrase.toLowerCase()) : undefined;
  if (phrase && !condition) return examples;
  return selection(target, condition);
}

function customTrade(text: string): Condition | undefined {
  const sized =
    /^(buys?|sells?) (?:of |at least |of at least )?([\d.]{1,20}) sui(?: or more)?$/.exec(text);
  if (sized) {
    const minSui = amount(sized[2]);
    if (minSui) return { kind: sized[1].startsWith("buy") ? "buy" : "sell", minSui };
  }
  const change =
    /^(price|volume|liquidity) (up|down|rises|drops|falls) (\d{1,4}(?:\.\d{1,2})?)% (?:in|over) (\d{1,2}) ?(?:m|mins?|minutes?)$/.exec(
      text,
    );
  if (!change) return;
  return trend(change);
}
function trend([, metric, direction, percentage, window]: RegExpExecArray): Condition | undefined {
  const up = ["up", "rises"].includes(direction);
  const minutes = Number(window);
  const value = exactDecimal(percentage);
  if (!value) return;
  const bps = Number(unitsAt(value, 2, "floor"));
  if (!bps || (!up && bps > 10000) || !minutes || minutes > 60) return;
  if (metric === "volume") return up ? { kind: "volumeRise", bps, minutes } : undefined;
  if (metric === "liquidity") return up ? undefined : { kind: "liquidityDrop", bps, minutes };
  return { kind: up ? "rise" : "drop", bps, minutes };
}
