import { z } from "zod";

import { APP_CHAINS, appChainSchema, type AppChain, type AppConfig } from "@blast/core/modules/social/contracts/app-orders.ts";

import { usdAtoms, usdText } from "./amounts.ts";
import type { MovePort, Ports } from "./chains.ts";
import { parchmentSettingsSchema } from "./perps/parchment/settings.ts";

const switches = z.strictObject({ buy: z.boolean().default(false), sell: z.boolean().default(false), withdraw: z.boolean().default(false) });
const off = { buy: false, sell: false, withdraw: false };
const dollars = z.string().transform((text, context) => {
  const value = usdAtoms(text);
  if (value === null) context.addIssue({ code: "custom", message: "not an amount in dollars" });
  return value ?? 0n;
});
const country = z.string().regex(/^[A-Z]{2}$/);
/** jose, 28 December 2026: 0.05% of the size, when a position opens and when it closes. People allow no more than this. */
const MOST_AFTERMATH_FEE_BPS = 5;
const bps = z.number().int().min(0).max(1_000);

/**
 * What the app may do on this deployment (`BLAST_APP_ORDERS_JSON`). Without it everything is off. A mistake stops the
 * start: a wrong switch must never open a chain, and a wrong fee must never go live.
 */
const settingsSchema = z.strictObject({
  home_chain: appChainSchema.default("sui"),
  chains: z.strictObject({ sui: switches.default(off), solana: switches.default(off), robinhood: switches.default(off) })
    .default({ sui: off, solana: off, robinhood: off }),
  /** Directions that are on, as `sui>solana`. Each is one direct move. */
  moves: z.array(z.templateLiteral([appChainSchema, ">", appChainSchema])).default([]),
  fees_bps: z.strictObject({ meme: bps, coin: bps, stock: bps, sui_meme: bps }).default({ meme: 100, coin: 30, stock: 30, sui_meme: 30 }),
  /** Other launchpads whose coins may be bought before they graduate. Selling there needs no switch, so nobody is stuck with a coin. */
  pads: z.strictObject({ popular: z.boolean().default(false), suipump: z.boolean().default(false) }).default({ popular: false, suipump: false }),
  /** Whether trades follow a launchpad to a newer version of its contract. Off: buying there stops until the version was read. */
  pad_upgrades: z.boolean().default(false),
  stocks: z.strictObject({ on: z.boolean(), terms_version: z.string().min(1).max(32), countries_off: z.array(country).min(1) })
    .default({ on: false, terms_version: "1", countries_off: ["US"] }),
  max_order_usd: dollars.default(25_000_000n),
  /** The most Blast pays in network fees and deposits for one person in 24 hours. */
  daily_network_cost_usd: dollars.default(1_000_000n),
  /**
   * Each switch stops only what makes something new. Closing, cancelling and taking money back always work.
   * A person allows Blast's fee once, with the first trade that opens something. Ways out carry it after that, and never ask for it.
   */
  perps: z.strictObject({
    terms_version: z.string().min(1).max(32), countries_off: z.array(country),
    max_margin_usd: dollars, max_leverage: z.number().int().min(1).max(1_000).nullable().default(null),
    aftermath: z.strictObject({
      open: z.boolean().default(false), limit: z.boolean().default(false),
      /** The address that may run a stop. Without one there are no stops. */
      stop_executor: z.string().regex(/^0x[0-9a-f]{64}$/).nullable().default(null),
      cancel_all_markets: z.number().int().min(1).max(10).default(10),
      /** Blast's number at Aftermath, as in the app's list of contracts, and its part of the size. Null takes no fee. */
      partner: z.strictObject({ id: z.number().int().min(0).max(4_294_967_295), feeBps: z.number().int().min(1).max(MOST_AFTERMATH_FEE_BPS) }).nullable().default(null),
    }).default({ open: false, limit: false, stop_executor: null, cancel_all_markets: 10, partner: null }),
    parchment: parchmentSettingsSchema.default({ open: false, builder: null }),
  }).nullable().default(null),
  min_app_version: z.string().default("1.0.0"),
});
export type AppOrderSettings = Readonly<z.infer<typeof settingsSchema>>;

export function parseAppOrderSettings(json: string | undefined): AppOrderSettings {
  try {
    return settingsSchema.parse(json?.trim() ? JSON.parse(json) : {});
  } catch {
    throw new Error("BLAST_APP_ORDERS_JSON is not valid.");
  }
}

/** The direct moves from one chain to another: one, two through Solana, or none when that way is off or has no port. */
export function movesBetween(settings: AppOrderSettings, ports: Ports, from: AppChain, to: AppChain): readonly MovePort[] {
  const direct = (start: AppChain, end: AppChain) =>
    settings.moves.includes(`${start}>${end}`) ? ports.moves.find((move) => move.from === start && move.to === end) : undefined;
  const one = direct(from, to);
  if (one) return [one];
  const first = direct(from, "solana");
  const second = direct("solana", to);
  return first && second ? [first, second] : [];
}

export const chainInUse = (settings: AppOrderSettings, chain: AppChain): boolean => Object.values(settings.chains[chain]).some(Boolean);

/** What the app shows and hides. A chain without a port is off, whatever the switch says. */
export function configView(settings: AppOrderSettings, ports: Ports, homeChain: AppChain): AppConfig {
  const chain = (name: AppChain) => {
    const trades = ports.chains[name] !== undefined && ports.trades[name] !== undefined;
    return {
      buy: settings.chains[name].buy && trades,
      sell: settings.chains[name].sell && trades,
      withdraw: settings.chains[name].withdraw && ports.chains[name] !== undefined && ports.sends[name] !== undefined,
    };
  };
  const directions = APP_CHAINS.flatMap((from) => APP_CHAINS.filter((to) => to !== from).map((to) => ({ from, to })));
  return {
    home_chain: homeChain,
    chains: { sui: chain("sui"), solana: chain("solana"), robinhood: chain("robinhood") },
    moves: directions.map(({ from, to }) => {
      const moves = movesBetween(settings, ports, from, to);
      return {
        from, to, via: from === "solana" || to === "solana" ? null : "solana", on: moves.length > 0,
        min_usd: usdText(moves.reduce((most, move) => (move.minUsd > most ? move.minUsd : most), 0n)),
      };
    }),
    fees_bps: settings.fees_bps,
    stocks: { on: settings.stocks.on, terms_version: settings.stocks.terms_version },
    max_order_usd: usdText(settings.max_order_usd),
    perps: perpsView(settings.perps),
    min_app_version: settings.min_app_version,
  };
}

/** Null takes perps out of the app. A person with an open position still reads and closes it. */
function perpsView(perps: AppOrderSettings["perps"]): AppConfig["perps"] {
  if (!perps) return null;
  const { aftermath, parchment } = perps;
  const always = { close: true, withdraw: true };
  return {
    terms_version: perps.terms_version,
    venues: {
      aftermath: {
        ...always, open: aftermath.open, limit: aftermath.open && aftermath.limit, stop: aftermath.stop_executor !== null, fee_bps: aftermath.partner?.feeBps ?? 0, fee_on: "size",
        cancel_all_markets: aftermath.cancel_all_markets,
      },
      parchment: { ...always, open: parchment.open, limit: false, stop: false, fee_bps: parchment.builder?.newTrades ? parchment.builder.feeBps : 0, fee_on: "profit" },
    },
    max_margin_usd: usdText(perps.max_margin_usd), max_leverage: perps.max_leverage,
  };
}
