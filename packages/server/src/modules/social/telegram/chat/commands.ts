import type { Plan } from "../assistant.ts";

function fromButton(text: string): Plan {
  const found = /^(coin|buy|sell):([\w-]{43})$/.exec(text);
  if (found) {
    const query = "0x" + Buffer.from(found[2], "base64url").toString("hex");
    if (found[1] === "coin") return { kind: "coin", query };
    return {
      kind: found[1] === "buy" ? "buy" : "sell",
      query,
      amount: found[1] === "buy" ? "0.1" : "10",
    };
  }
  if (text === "launches" || text === "balance" || text === "alerts") return { kind: text };
  return { kind: "help" };
}

export function shortcut(text: string, callback: boolean): Plan | null {
  if (callback) return fromButton(text);
  if (text === "/launches" || text === "/alerts" || text === "/balance")
    return { kind: text.slice(1) as "launches" | "alerts" | "balance" };
  const id = /^(?:https:\/\/(?:www\.)?blast\.fun\/coin\/)?(0x[0-9a-f]{64}(?:::\w+::\w+)?)$/.exec(
    text,
  );
  if (id) return { kind: "coin", query: id[1] };
  const symbol =
    /^(?:how much is |price of )?\$([a-z][a-z0-9_]{0,31})[?!.]?$/i.exec(text)?.[1] ??
    /^[A-Z][A-Z0-9_]{1,15}$/.exec(text)?.[0];
  if (
    symbol &&
    !/^(?:SUI|USDC|USDT|BUY|SELL|HELP|HI|HELLO|START|STOP|YES|NO|OK|ALERTS|BALANCE|STATUS|WALLET|SWAP|DCA|WATCH|FORGET|DISCONNECT)$/i.test(
      symbol,
    )
  )
    return { kind: "coin", query: symbol };
  const args = /^\/(buy|sell) (\S+) (\d+(?:\.\d+)?)$/.exec(text);
  if (args) return { kind: args[1] === "buy" ? "buy" : "sell", query: args[2], amount: args[3] };
  if (/^\/coin \S+$/.test(text)) return { kind: "coin", query: text.slice(6) };
  if (text.startsWith("/")) return { kind: "help" };
  return null;
}
