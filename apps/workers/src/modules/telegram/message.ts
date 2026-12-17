import { compareDecimal } from "@blast/core/modules/social/items/decimal.ts";
import { quantumCoins } from "./qsui.ts";
import { burned, burnedTotal, coinUrl, details } from "./context.ts";
import { priority, type Post, type Trade } from "./events.ts";

function amount(trade: Trade): string {
  const { amount, unit, decimals } = trade;
  if (!amount || !unit || decimals === null || decimals < 0 || decimals > 38 || !/^\d+$/.test(amount)) return "";
  const digits = amount.padStart(decimals + 1, "0");
  const point = digits.length - decimals;
  const fraction = digits.slice(point).replace(/0+$/, "");
  return `${BigInt(digits.slice(0, point)).toLocaleString("en-US")}${fraction ? "." + fraction : ""} ${unit}`;
}

// Each row fits a narrow Telegram bubble. Never turn recap volume into a big buy.
function buyBurst(trade: Trade | undefined, qsui = false): string {
  const usd = trade?.side === "buy" ? trade.buyUsd ?? 0 : 0;
  if (qsui) return quantumCoins(usd);
  if (usd < 100) return "";
  const green = "🟢".repeat(6);
  if (usd >= 5000) return `🐋${green}🐋\n🚀${green}🚀\n🔥${green}🔥\n`;
  if (usd >= 1000) return `🚀${green}🚀\n🔥${green}🔥\n`;
  if (usd >= 500) return `🔥${green}🔥\n`;
  return "🟢🟢🟢🟢\n";
}

function tradeText(trade: Trade, qsui: boolean): string {
  const icon = { buy: "🟢", fill: "⚡" }[trade.side];
  const label = { buy: "Bought", fill: "Opening fill" }[trade.side];
  return buyBurst(trade, qsui).trimEnd() || `${icon} ${label}`;
}

function meter(bps: number): string {
  const filled = Math.floor(bps / 1000);
  const bar = "▰".repeat(filled) + "▱".repeat(10 - filled);
  return `<code>${bar}</code>  <b>${bps / 100}%</b>`;
}

function milestone(post: Post, name: string, qsui: boolean) {
  const action = post.trade ? `\n\n${tradeText(post.trade, qsui)}` : "";
  if (post.level === 10000) return `🎯 <b>${name} hit 100%!</b>\n\nTarget reached · Migration pending${action}`;
  const title = post.level === 9000 ? "🔥" : "⚡";
  return `${title} <b>${name} crossed ${Number(post.level) / 100}%</b>\n\n` +
    `${meter(post.progress!)}\n${post.level === 9000 ? "Final stretch" : "Over halfway"} to graduation${action}`;
}

function tradeHeadline(name: string, qsui: boolean, trade?: Trade, progress?: number): string {
  if (!trade) throw new Error("telegram.invalid_trade");
  const title = trade.side === "buy" && (trade.buyUsd ?? 0) >= 5000 ? "Whale buy!" :
    { buy: "Buy!", fill: "Opening fill" }[trade.side];
  const icon = { buy: "🟢", fill: "⚡" }[trade.side];
  const burst = buyBurst(trade, qsui);
  return `${burst ? "" : icon + " "}<b>${name} · ${title}</b>` + (burst ? "\n" + burst.trimEnd() : "") +
    (progress !== undefined && progress < 10000 ? `\n${meter(progress)} to graduation` : "");
}

// A burn is its own event, never framed as a sale.
function burnHeadline(post: Post, name: string): string {
  const { burn, progress } = post;
  const amount = burn && burned(burn);
  const total = burn && burnedTotal(burn);
  if (!burn || !amount) throw new Error("telegram.invalid_burn");
  const ticker = post.symbol.startsWith("$") ? post.symbol.slice(1) : "";
  return `🔥 <b>${name} · Burned!</b>\n🔥🔥🔥🔥🔥🔥\n\n` +
    `<b>${amount}${ticker ? " " + ticker : ""}</b> burned forever` +
    (total ? `\n🔥 <b>${total}${ticker ? " " + ticker : ""}</b> burned in total` : "") +
    (progress !== undefined && progress < 10000 ? `\n${meter(progress)} to graduation` : "");
}

function headline(post: Post, name: string, single: boolean, qsui: boolean): string {
  const { kind, trade, progress } = post;
  switch (kind) {
    case "vesting": {
      const lock = post.lock!;
      return `🔒 <b>${name} · ${lock.dev ? "Dev vested" : "Tokens locked"}</b>\n\n` +
        `<b>${lock.amount} ${post.symbol}</b>\n${lock.timing}\n` +
        `${lock.cancelable ? "Cancelable" : "Irrevocable"} · ${lock.plan}`;
    }
    case "launch":
    case "opening":
      return `🚀 <b>${name} just launched!</b>` +
        (kind === "opening" ? "\n⚡ Opening round" : "") +
        (trade ? `\n\n${buyBurst(trade) || "🟢 "}First buy` + (single ? "" : ` · <b>${amount(trade) || "confirmed"}</b>`) : "");
    case "graduated": return `🎓 <b>${name} graduated!</b>\n\n🏁 ${post.presale ? "Presale" : "Bonding curve"} complete · Migration confirmed`;
    case "level": return milestone(post, name, qsui);
    case "trade": return tradeHeadline(name, qsui, trade, progress);
    case "burn": return burnHeadline(post, name);
  }
}

function largerBuy(best: Trade | undefined, trade: Trade | undefined, qsui: boolean) {
  if (qsui && trade?.side === "buy" && trade.usd) {
    return compareDecimal(trade.usd, best?.usd ?? "0") > 0 ? trade : best;
  }
  return (trade?.buyUsd ?? 0) > (best?.buyUsd ?? 0) ? trade : best;
}

function recap(posts: Post[], label: (post: Post) => string, qsui: boolean): string {
  const lines: string[] = [];
  const coins = [...new Set(posts.map((post) => post.launch))];
  for (const id of coins.slice(0, 3)) {
    const group = posts.filter((post) => post.launch === id);
    const counts = (["buy", "fill"] as const).flatMap((side) => {
      const trades = group.flatMap(({ trade }) => trade?.side === side ? [trade] : []);
      if (!trades.length) return [];
      const first = trades[0];
      const same = first.asset && trades.every((t) => t.asset === first.asset && t.unit === first.unit &&
        t.decimals === first.decimals && amount(t));
      const total = same ? amount({ ...first, amount: trades.reduce((sum, t) => sum + BigInt(t.amount!), 0n).toString() }) : "";
      const noun = side === "fill" ? "opening fill" : side;
      return [`${side === "buy" ? "🟢" : "⚡"} ${trades.length} ${noun}${trades.length === 1 ? "" : "s"}${total ? " · " + total : ""}`];
    });
    const largest = group.reduce<Trade | undefined>((best, { trade }) => largerBuy(best, trade, qsui), undefined);
    const burst = buyBurst(largest, qsui);
    const highlight = burst && largest ? `\n${burst}${qsui ? "Largest" : "Large"} buy · <b>${amount(largest) || "confirmed"}</b>` : "";
    lines.push(`<b>${label(group[0])}</b>\n${counts.join("\n")}${highlight}`);
  }
  if (coins.length > 3) lines.push(`+ ${coins.length - 3} more coins`);
  return `⚡ <b>${posts.length} trade${posts.length === 1 ? "" : "s"} on Blast</b>\n\n${lines.join("\n\n")}`;
}

export function message(posts: Post[], now: number, buyer = "", qsui = false) {
  const first = posts[0];
  const trades = first.kind === "trade";
  const old = now - first.ms >= 120_000;
  const names = new Map<string, Set<string>>();
  for (const { symbol, launch } of posts) {
    if (!names.has(symbol)) names.set(symbol, new Set());
    names.get(symbol)!.add(launch);
  }
  const label = ({ symbol, launch }: Post) => names.get(symbol)!.size > 1
    ? `${symbol} · ${launch.slice(0, 6)}…${launch.slice(-4)}` : symbol;
  const single = posts.length === 1;
  const title = (p: Post) => `<a href="${coinUrl(p)}">${label(p)}</a>`;
  const content = trades && !single ? recap(posts, label, qsui)
    : posts.map((p) => headline(p, title(p), single, qsui)).join("\n\n");
  const extra = single ? details(first, first.trade ? amount(first.trade) : "", buyer) : "";
  const estimate = single && first.trade?.usd ? "<i>USD estimates</i> · " : "";
  const attribution = qsui ? `\n\n${estimate}<a href="https://blast.fun/">Visit Blast ↗</a>` : "";
  const links = [...new Map(posts.map((p) => [p.launch, p])).values()].slice(0, 3);
  const date = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
  return {
    parse_mode: "HTML",
    text: (old ? `Earlier · ${date(first.ms)} UTC\n` : "") + (old ? content.replaceAll("just launched", "launched") : content) +
      (extra ? "\n\n" + extra : "") + attribution,
    disable_notification: priority(first) !== 0 || old,
    link_preview_options: { is_disabled: true },
    reply_markup: {
      inline_keyboard: links.map((post) => [...(post.kind === "vesting" ? [{
        text: "View lock ↗", url: "https://www.blast.fun/vesting/" + post.source.slice(8),
      }] : []), {
        text: qsui ? "Buy $QSUI on Blast ↗" : `Open ${label(post)} ↗`, url: coinUrl(post),
      }]),
    },
  };
}

// A quiet trade takes one slot. Under pressure, wait for a full window
// from the oldest unsent trade. Lifecycle roundups retain every link.
export function choose(posts: Post[], now: number, sends: number[]): Post[] {
  const first = posts[0];
  if (!first) return [];
  if (first.kind === "vesting") return [first];
  if (priority(first) === 0) {
    const lifecycle = posts.filter((post) => priority(post) === 0 && post.kind !== "vesting");
    return lifecycle.slice(0, lifecycle.length > 3 ? 3 : 1);
  }
  if (first.kind === "level" || first.kind === "burn") return [first];
  const burst = sends.filter((ms) => ms > first.ms - 30_000).length >= 3 || posts.length > 3;
  if (!burst && now - first.ms < 30_000) return [first];
  if (now - first.ms < 30_000) return [];
  return posts.filter((post) => post.kind === "trade" && (post.ms < first.ms + 30_000 || now - post.ms >= 120_000));
}
