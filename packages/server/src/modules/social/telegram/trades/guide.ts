import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";

import type { BotReply, ManualRequest } from "../bot.ts";
import { encode, home } from "../chat/cards.ts";
import type { ManualStore } from "../manual-store.ts";
import type { TelegramLink } from "../store.ts";
import type { TrialStore } from "../trial-store.ts";
import type { AiWallet } from "../wallet/index.ts";
import { noWallet, receipt, reviewCard, slippage, spend, unavailable } from "./guide-cards.ts";
import {
  amounts,
  fresh,
  isPaper,
  preview,
  readLaunch,
  sameTerms,
  tolerances,
  withinTolerance,
  type Markets,
  type PaperOrder,
} from "./guide-quote.ts";

type Options = {
  store: Pick<
    ManualStore,
    "create" | "get" | "reviewPaper" | "claimPaper" | "cancel" | "finishPaper"
  >;
  market: Markets;
  access: Pick<TrialStore, "canUse">;
  wallet?: (
    link: TelegramLink,
    initial: boolean,
  ) => Promise<Pick<AiWallet, "address" | "network"> | null>;
};

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

// Only the trusted private Telegram button handler can enter this flow. There
// is deliberately no signer, model tool or live order claim in this interface.
export function createTradeGuide({ store, market, access, wallet }: Options) {
  async function address(link: TelegramLink, initial = false) {
    const ai = await wallet?.(link, initial).catch(() => null);
    return ai?.network === "sui:mainnet" && isSuiAddress(ai.address) && ai.address !== link.address
      ? ai.address
      : null;
  }

  async function begin(link: TelegramLink, messageId: number, parts: string[]) {
    const [, action, key, amount, bps] = parts;
    if (!/^[\w-]{43}$/.test(key)) {
      return unavailable;
    }
    const launchId = "0x" + Buffer.from(key, "base64url").toString("hex");
    if (encode(launchId) !== key) {
      return unavailable;
    }
    const coin = await readLaunch(market, launchId);
    if (!coin) {
      return unavailable;
    }
    if (action === "buy" && parts.length === 3) {
      return spend(coin.symbol, key);
    }
    if (!amounts.includes(amount)) {
      return unavailable;
    }
    if (action === "size" && parts.length === 4) {
      return slippage(coin.symbol, key, amount);
    }
    if (action !== "quote" || parts.length !== 5 || !tolerances.some((n) => String(n) === bps)) {
      return unavailable;
    }
    const terms = preview(market, coin, amount, Number(bps));
    if (!terms) {
      return unavailable;
    }
    const walletAddress = await address(link, true);
    if (!(await access.canUse(link)) || !fresh(coin.asOf)) {
      return unavailable;
    }
    if (!walletAddress) {
      return noWallet(terms, coin.asOf);
    }
    const order = await store.create(
      link,
      {
        ...terms,
        mode: "paper",
        side: "buy",
        walletAddress,
        walletId: "ai-" + link.accountId,
      },
      "paper:" + link.grantId + ":" + messageId,
    );
    if (
      !order ||
      !uuid.test(order.id) ||
      !isPaper(order, link, order.id, "open") ||
      !sameTerms(terms, order) ||
      order.walletAddress !== walletAddress
    ) {
      return unavailable;
    }
    return reviewCard(order, false);
  }

  async function recheck(link: TelegramLink, order: PaperOrder) {
    const coin = await readLaunch(market, order.launchId);
    if (!coin) {
      return null;
    }
    const terms = preview(market, coin, order.amount, order.slippageBps);
    if (
      !terms ||
      !withinTolerance(order, terms, coin.decimals) ||
      (await address(link)) !== order.walletAddress ||
      !(await access.canUse(link)) ||
      !fresh(coin.asOf) ||
      order.expiresAtMs <= Date.now()
    ) {
      return null;
    }
    return { terms, checkpoint: coin.checkpoint };
  }

  async function confirm(link: TelegramLink, order: PaperOrder) {
    const { id } = order;
    const claimed = await store.claimPaper(link, id);
    if (!claimed) {
      return unavailable;
    }
    const valid =
      isPaper(claimed, link, id, "simulating") &&
      sameTerms(order, claimed) &&
      claimed.walletAddress === order.walletAddress &&
      claimed.expiresAtMs === order.expiresAtMs;
    const result = valid ? await recheck(link, claimed).catch(() => null) : null;
    const recorded = await store.finishPaper(
      link,
      id,
      result ? "simulated" : "failed",
      result ? { output: result.terms.output, checkpoint: result.checkpoint } : undefined,
    );
    return recorded && result ? receipt(order, result.terms, result.checkpoint) : unavailable;
  }

  return async function guide({
    link,
    callback,
    sender,
    text,
    messageId,
  }: ManualRequest): Promise<BotReply | null> {
    if (!callback || !link || sender !== link.telegramId || !text.startsWith("t:")) {
      return null;
    }
    if (!Number.isSafeInteger(messageId) || messageId < 1 || text.length > 64) {
      return unavailable;
    }
    try {
      const parts = text.split(":");
      const [, action, id] = parts;
      if (action !== "cancel" && !(await access.canUse(link))) {
        return {
          text: "This paper preview needs active trial access. Live trading is off.",
          buttons: [home],
        };
      }
      if (["buy", "size", "quote"].includes(action)) {
        return await begin(link, messageId, parts);
      }
      if (parts.length !== 3 || !uuid.test(id)) {
        return unavailable;
      }
      const order = await store.get(link, id);
      if (!isPaper(order, link, id, "open") && !isPaper(order, link, id, "reviewed")) {
        return unavailable;
      }
      if (action === "cancel" && (await store.cancel(link, id))) {
        return { text: "Paper buy cancelled. No funds moved.", buttons: [home] };
      }
      if (
        action === "wallet" &&
        (await recheck(link, order)) &&
        (await store.reviewPaper(link, id, order.status === "reviewed" ? "reviewed" : "open"))
      ) {
        return reviewCard(order, true);
      }
      if (action === "confirm" && order.status === "reviewed") {
        return await confirm(link, order);
      }
      return unavailable;
    } catch {
      return unavailable;
    }
  };
}
