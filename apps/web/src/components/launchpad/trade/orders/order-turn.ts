import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import type { OrderMarket } from "./order-math.ts";
import { OrderSignError } from "./use-orders.ts";

/** How long an approved transaction without an answer holds the next order back. */
const SENDING_MS = 30_000;

/** The order a wallet was last asked for on one coin, and until when something it approved may be on its way. */
type Turn = { sendingUntil: number };

/** Outside the page: an order whose page was left goes on until its wallet answers. */
const turns = new Map<string, Turn>();

export type OrderTurn = Readonly<{
  /** `sends`: what is signed goes to Sui right after. */
  sign: <Signed>(ask: () => Promise<Signed>, sends: boolean) => Promise<Signed>;
  /** What was sent has its answer. */
  answered: () => void;
  /** The order is over. `unsure`: something it sent may still land, so it holds the next one back for the rest of its time. */
  end: (unsure: boolean) => void;
}>;

/** The trader pressed a newer order while the wallet was still asked for this one. */
export class OrderReplacedError extends OrderSignError {}

/**
 * Makes this press the wallet's one order on `coin`: each signature for it goes through `sign`, and `end` is for when it
 * is over. The newest press wins. An older order that its wallet approves late is never sent, so a wallet window left open
 * neither blocks the trader nor places a second order. Only one already on its way holds the next back, as nothing can stop it.
 * Orders on different coins are different decisions, and stand side by side.
 */
export function takeOrderTurn(wallet: string, coin: Pick<OrderMarket, "coinType" | "symbol">): OrderTurn {
  const key = `${normalizeSuiAddress(wallet)}:${normalizeStructTag(coin.coinType)}`;
  if (Date.now() < (turns.get(key)?.sendingUntil ?? 0)) throw new OrderSignError(`Your last ${coin.symbol} order may still be on its way. Try again in a moment.`);
  const turn: Turn = { sendingUntil: 0 };
  turns.set(key, turn);
  const check = () => {
    if (turns.get(key) !== turn) throw new OrderReplacedError(`You started a newer ${coin.symbol} order, so this one was not sent.`);
  };
  return {
    sign: async (ask, sends) => {
      check();
      turn.sendingUntil = 0;
      const signed = await ask();
      check();
      if (sends) turn.sendingUntil = Date.now() + SENDING_MS;
      return signed;
    },
    answered: () => {
      turn.sendingUntil = 0;
    },
    end: (unsure) => {
      if (!unsure && turns.get(key) === turn) turns.delete(key);
    },
  };
}

/** Every wallet's turn is free again. Exported for tests, which share this page's memory. */
export const forgetOrderTurns = () => turns.clear();
