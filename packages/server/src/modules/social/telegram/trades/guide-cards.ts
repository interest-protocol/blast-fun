import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { BotReply } from "../bot.ts";
import { button, encode, home } from "../chat/cards.ts";
import { amounts, average, tolerances, type PaperOrder, type Terms } from "./guide-quote.ts";

export const unavailable = {
  text: "This preview is unavailable or expired. Open the alert again for a new quote. No funds moved.",
  buttons: [home],
};

export function spend(symbol: string, key: string): BotReply {
  return {
    text: `Paper buy · $${symbol} on Blast\nChoose a simulated spend of up to 1 SUI. Live trading is off.`,
    buttons: [
      amounts.map((amount) => button(amount + " SUI", "t:size:" + key + ":" + amount)),
      home,
    ],
  };
}

export function slippage(symbol: string, key: string, amount: string): BotReply {
  return {
    text: `Paper buy · $${symbol} · ${amount} SUI\nChoose maximum slippage. I’ll skip the simulation if the quote falls below your minimum.`,
    buttons: [
      tolerances.map((bps) => button(bpsPercent(bps), `t:quote:${key}:${amount}:${bps}`)),
      home,
    ],
  };
}

function details(terms: Terms) {
  return [
    "Blast · Sui mainnet",
    "Spend " + terms.amount + " SUI · Estimate " + terms.output + " " + terms.symbol,
    "Average ≈ " + average(terms) + " SUI per token",
    "Minimum " +
      terms.minimum +
      " " +
      terms.symbol +
      " · Max slippage " +
      bpsPercent(terms.slippageBps),
    "Coin type " + terms.coinType,
    "Launch " + terms.launchId,
  ];
}

const off = "Simulation only. Live trading is off. No gas, signature or transfer.";

export function noWallet(terms: Terms, asOf: string): BotReply {
  return {
    text: [
      "Paper quote · View only",
      ...details(terms),
      "Quote expires " + new Date(Date.parse(asOf) + 15_000).toISOString(),
      "Connect a separate AI wallet in Blast settings to confirm a simulation.",
      off,
    ].join("\n"),
    buttons: [
      [button("AI wallet", "wallet"), button("New quote", "t:buy:" + encode(terms.launchId))],
      home,
    ],
  };
}

export function reviewCard(order: PaperOrder, confirm: boolean): BotReply {
  const next = confirm
    ? button("Simulate " + order.amount + " SUI", "t:confirm:" + order.id)
    : button("Review AI wallet", "t:wallet:" + order.id);
  return {
    text: [
      confirm ? "Confirm AI wallet · Paper buy" : "Review paper buy",
      ...details(order),
      "Expires " + new Date(order.expiresAtMs).toISOString(),
      confirm && "Separate AI wallet " + order.walletAddress,
      off,
    ]
      .filter(Boolean)
      .join("\n"),
    buttons: [[next, button("Cancel", "t:cancel:" + order.id)]],
  };
}

export function receipt(order: PaperOrder, result: Terms, checkpoint: string): BotReply {
  return {
    text: [
      "Paper buy simulated · No funds moved",
      result.amount + " SUI → " + result.output + " " + result.symbol,
      "Average ≈ " + average(result) + " SUI per token",
      "Reviewed minimum " + order.minimum + " · Max slippage " + bpsPercent(order.slippageBps),
      "AI wallet " + order.walletAddress,
      "Launch " + order.launchId,
      "Quote checkpoint " + checkpoint,
      "No transaction was signed or broadcast.",
    ].join("\n"),
    buttons: [[button("View coin", "coin:" + encode(order.launchId))], home],
  };
}
