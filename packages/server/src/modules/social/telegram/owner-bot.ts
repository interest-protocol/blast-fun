import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { SUI_DECIMALS } from "@mysten/sui/utils";

import { exactText } from "@blast/core/lib/exact-amount.ts";
import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { autocommitRead } from "@blast/core/modules/database/transaction.ts";
import { mainnetNodeUrl } from "@blast/core/modules/presale/deployment/node.ts";
import { createAssistant } from "./assistant.ts";
import { createTelegramBalanceReader } from "./balance.ts";
import {
  balanceText,
  createTelegramHandler,
  telegramTransport,
  type BotReply,
  type ManualRequest,
} from "./bot.ts";
import type { TelegramHandler } from "./bot-queue.ts";
import { incoming } from "./bot-wire.ts";
import { membership } from "./chat/membership.ts";
import { telegramBotToken, telegramConfig } from "./config.ts";
import { createManualStore } from "./manual-store.ts";
import { telegramWalletMemberSql } from "./membership.ts";
import { createOwnerBuy } from "./owner-buy.ts";
import { armOwnerAuto } from "./owner-executor.ts";
import { createOwnerBuyStore } from "./owner-store.ts";
import { createTelegramStore, type TelegramLink } from "./store.ts";
import { createTrialStore, trialInvites, type Access } from "./trial-store.ts";
import { createBotWalletReader } from "./wallet/index.ts";
import { createWalletProjectionReader } from "./wallet/projection.ts";

const page = "https://dev.blast.fun/telegram";
const reconnect = { text: "Connect Telegram on Blast.\n" + page };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const sui = (mist: string) => exactText({ n: BigInt(mist), scale: SUI_DECIMALS }) + " SUI";

class OwnerBotError extends Error {
  override readonly name = "OwnerBotError";
}

export async function pollTelegramOwner(
  pool: Pool,
  signal: AbortSignal,
  env: Readonly<Record<string, string | undefined>>,
) {
  const config = telegramConfig(env);
  const token = telegramBotToken(env);
  const baseUrl = mainnetNodeUrl(env);
  const invites = trialInvites(env.BLAST_TELEGRAM_TRIAL_IDS);
  const [sender] = invites;
  const planner = createAssistant(env);
  if (
    !config?.ownerAccountId ||
    !config.ownerDid ||
    !config.ownerBuy ||
    !token ||
    !baseUrl ||
    !sender ||
    sender !== env.BLAST_TELEGRAM_TRIAL_IDS?.trim() ||
    !Number.isSafeInteger(Number(sender))
  ) {
    throw new OwnerBotError("telegram_owner_not_configured");
  }

  const assistant = planner;
  const botId = config.clientId;
  const ownerAccountId = config.ownerAccountId;
  const ownerDid = config.ownerDid;
  const { quote, symbol } = createOwnerBuy(baseUrl, config.ownerBuy);
  const reviewOnly = `Only 0.001 SUI of ${symbol} at 0.5% max slippage is available for review.`;
  const bot = telegramTransport(token, signal);
  await bot.check(config);
  const store = createTelegramStore(pool, botId);
  const { ownerDid: linkedDid } = createManualStore(pool, botId);
  const { request } = createOwnerBuyStore(pool, botId, config);
  const access = createTrialStore(pool, botId, invites);
  const balance = createTelegramBalanceReader(baseUrl);
  const wallet = createBotWalletReader(createWalletProjectionReader(pool, botId), balance);

  async function verified(link: TelegramLink) {
    return (
      link.telegramId === sender &&
      link.accountId === ownerAccountId &&
      isSuiAddress(link.address) &&
      !!link.grantId &&
      (await linkedDid(link)) === ownerDid
    );
  }

  // The shared handler uses bySender before reading data and again before delivery.
  const ownerStore = {
    claim: store.claim,
    revoke: store.revoke,
    async bySender(id: string) {
      const link = await store.bySender(id);
      return link && (await verified(link)) ? link : null;
    },
    bySenderForRevocation: store.bySenderForRevocation,
    async issueCode(challenge: string, id: string) {
      // A pending challenge could predate the owner-only pilot.
      const owner = await autocommitRead(
        pool,
        "social",
        `SELECT 1 FROM social_telegram_links l
         WHERE l.bot_id = $1 AND l.account_id = $2 AND l.challenge_hash = $4
           AND l.grant_id IS NULL AND ${telegramWalletMemberSql("l.account_id", "l.address", "$3")}`,
        [botId, ownerAccountId, ownerDid, hash(challenge)],
      );
      return owner.rowCount === 1 ? store.issueCode(challenge, id) : null;
    },
  };

  const configured = !!(env.BLAST_TELEGRAM_AUTO_KEY || env.BLAST_TELEGRAM_AUTO_CONFIG);
  const arm = async () => {
    if (!configured) return null;
    return armOwnerAuto(
      pool, env, config, baseUrl, await ownerStore.bySender(sender),
      async (link) => !signal.aborted && await verified(link) && await access.canUse(link),
    );
  };
  // An expired or revoked signer must never take down /disconnect.
  const auto = await arm().catch(() => null);
  const inactive = "Auto unavailable. No trade. /disconnect stops the bot. Remove the signer separately on Blast.";
  const help = configured && !auto ? inactive : ownerHelp(symbol, !!auto);

  function handler(updateId: number, raw?: unknown) {
    return createTelegramHandler({
      botId,
      store: ownerStore,
      balance,
      send: bot.send,
      disconnectedText: configured ? "Bot disconnected. Remove the Privy signer separately on Blast.\n" + page : undefined,
      answerCallbackQuery: bot.answerCallbackQuery,
      manual: (turn) => respond(turn, updateId, raw),
      onDeliveryError: () => console.error("telegram_owner_delivery_failed"),
    });
  }

  // The Telegram update ID identifies this request across restarts. A message ID
  // is local to a chat and a callback can refer to an older message.
  const handle: TelegramHandler = async (update, overflow) => {
    const event = incoming.safeParse(update).data;
    if (!event) {
      return;
    }
    const source = "message" in event ? event.message : event.callback_query;
    if (String(source.from.id) !== sender) {
      // A previous owner may revoke only their existing private grant.
      if (!("message" in event) || event.message.text !== "/disconnect" ||
          event.message.from.id !== event.message.chat.id ||
          !(await store.bySenderForRevocation(String(source.from.id)))) return;
    }
    await handler(event.update_id, update)(event, overflow);
  };
  handle.inspect = handler(0).inspect;
  await bot.poll(handle, store.cleanup, 2);

  async function respond(turn: ManualRequest, updateId: number, raw: unknown): Promise<BotReply> {
    const { link, callback, text } = turn;
    if (!link) {
      return reconnect;
    }
    if (text === "/briefing" || text === "/balance") {
      return briefing(link, text === "/briefing");
    }
    if (configured && !auto) return { text: inactive };
    if (!assistant) return { text: "AI is offline. Use /briefing for live market data." };
    const consent = "trial:" + hash(link.grantId).slice(0, 24);
    if (callback) {
      if (text !== consent) {
        return { text: "Use /status for a fresh invitation." };
      }
      return plan(await access.activate(link), consent, help);
    }
    if (text === "/start" || text === "/status" || text === "/trial") {
      return plan(await access.status(link), consent, help);
    }
    if (text.startsWith("/")) {
      return { text: help };
    }

    if (text.trim().toLowerCase() === "swap") {
      return auto ? auto.execute(raw, link) : { text: "Auto is off. No trade." };
    }
    return natural(link, text, updateId, consent);
  }

  async function natural(
    link: TelegramLink,
    text: string,
    updateId: number,
    consent: string,
  ): Promise<BotReply> {
    const prompt = text.trim().replace(/ with (?:max )?0\.5% slippage[?!.]?$/i, "");
    if (!assistant) return { text: "AI is offline. Use /briefing for live market data." };
    const intent = await assistant(prompt, {
      lastCoin: null,
      meter: {
        reserve: () => access.reserve(link),
        settle: access.settle,
        release: access.release,
      },
    });
    if (intent.kind === "status") {
      return plan(await access.status(link), consent, help);
    }
    if (intent.kind === "balance") {
      return briefing(link, false);
    }
    if (intent.kind === "coin" && intent.query.toUpperCase() === symbol.toUpperCase()) {
      return briefing(link, true);
    }
    if (intent.kind === "clarify") {
      return { text: intent.question };
    }
    if (intent.kind !== "buy") {
      return { text: help };
    }
    if (intent.amount !== "0.001" || intent.query.toUpperCase() !== symbol.toUpperCase()) {
      return { text: reviewOnly };
    }
    if (/\bpreview\b/i.test(prompt)) {
      return briefing(link, true);
    }

    const estimate = await quote();
    if (auto) return { text: quoteText(estimate, symbol) + "\nQuote only. No trade.\n" + help };
    const details = quoteText(estimate, symbol);
    if (!(await verified(link)) || !(await request(link, updateId))) {
      return {
        text: "Review unavailable. Check your AI wallet on Blast.\n" + page,
      };
    }
    return {
      text: [
        details,
        "Review within 10 minutes. Blast will refresh the quote. Nothing moves until you sign.",
        page,
      ].join("\n"),
    };
  }

  async function briefing(link: TelegramLink, withQuote: boolean) {
    const [main, ai, estimate] = await Promise.all([
      balance(link.address).catch(() => null),
      wallet.read(link),
      withQuote ? quote().catch(() => null) : null,
    ]);
    const funds = ai?.balanceMist != null ? sui(ai.balanceMist) : "Refresh on Blast · " + page;
    const lines = [
      "Main wallet · " + (main ? balanceText(main) : "Balance unavailable"),
      "AI wallet · " + funds,
    ];
    if (withQuote) {
      lines.push(estimate ? quoteText(estimate, symbol) : symbol + " quote unavailable.");
    }
    return { text: lines.join("\n\n") };
  }
}

function quoteText(value: Awaited<ReturnType<ReturnType<typeof createOwnerBuy>["quote"]>>, symbol: string) {
  if (value.symbol !== symbol || value.amount !== "0.001" || value.slippageBps !== 50) {
    throw new OwnerBotError("telegram_owner_target_mismatch");
  }
  return [
    "0.001 SUI → about " + value.output + " " + symbol,
    "Minimum " + value.minimum + " " + symbol + " · Max slippage 0.5%",
    "Fee " + value.fee + " · Gas budget " + sui(value.gasBudgetMist),
    "Checkpoint " + value.checkpoint + " · " + value.asOf,
  ].join("\n");
}

function ownerHelp(symbol: string, auto: boolean) {
  return [
    `/briefing · Balances and live ${symbol} quote`,
    "/status · AI trial",
    auto
      ? `“swap” executes one ${symbol} buy. Blast limits it to 0.001 SUI, 0.5% slippage and up to 0.05 SUI gas.`
      : `Try “Buy 0.001 SUI of ${symbol}”. Review and sign on Blast.`,
    auto ? "/disconnect stops the bot. Remove the Privy signer separately on Blast." : "/disconnect · Remove access",
  ].join("\n");
}

function plan(state: Access, consent: string, help: string): BotReply {
  if (state.plan === "eligible") {
    return {
      text: help + "\n\n" + membership(state, true).text,
      buttons: [[{ text: "Start 3-day trial", data: consent }]],
    };
  }
  if (state.plan === "trial" || state.plan === "paid") {
    const left =
      state.plan === "trial" ? state.remaining + " tokens" : "$" + state.remaining.toFixed(6);
    return { text: "Blast AI · " + left + " left\n\n" + help };
  }
  return {
    text: "AI access paused. /briefing and /balance are still available.",
  };
}
