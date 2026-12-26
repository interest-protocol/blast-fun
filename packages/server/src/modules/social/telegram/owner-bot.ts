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
import { buyPrompt, quoteAction, quoteButtons, quoteCard } from "./owner-quote.ts";
import { isAutoAmount, legacyAmount, legacyTerms, type AutoTerms, swapAmount } from "./auto-config.ts";
import { createOwnerBuy } from "./owner-buy.ts";
import { armOwnerAuto } from "./owner-executor.ts";
import { createOwnerBuyStore } from "./owner-store.ts";
import { createTelegramStore, type TelegramLink } from "./store.ts";
import { createTrialStore, trialInvites, type Access } from "./trial-store.ts";
import { createBotWalletReader } from "./wallet/index.ts";
import { createWalletProjectionReader } from "./wallet/projection.ts";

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
  const origin = env.BLAST_TELEGRAM_WEB_ORIGIN;
  if (!origin || !/^https:\/\/(?:(?:dev|www)\.)?blast\.fun$/.test(origin))
    throw new OwnerBotError("telegram_owner_web_origin_required");
  const page = origin + "/telegram";
  const reconnect = { text: "Connect Telegram on Blast.\n" + page };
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
  const { preview: basePreview, quote, symbol } = createOwnerBuy(baseUrl, config.ownerBuy);
  const reviewOnly = `I need a valid SUI amount and the ticker ${symbol}. No swap sent.`;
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
  const preview = auto?.terms
    ? createOwnerBuy(baseUrl, config.ownerBuy, "auto", auto.terms.maxAmount, auto.terms).preview
    : basePreview;
  const inactive = "Auto unavailable. No trade. /disconnect stops the bot. Turn off Auto on Blast to revoke wallet access.";
  async function available(link: TelegramLink) {
    return auto && await auto.ready(link).catch(() => false) ? auto : null;
  }

  async function help(link: TelegramLink) {
    const current = await available(link);
    return configured && !current ? inactive : ownerHelp(symbol, current);
  }

  function handler(updateId: number, raw?: unknown) {
    return createTelegramHandler({
      botId,
      store: ownerStore,
      balance,
      send: bot.send,
      sendMessageDraft: bot.sendMessageDraft,
      disconnectedText: configured ? "Bot disconnected. Turn off Auto on Blast to revoke wallet access.\n" + page : undefined,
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
    if (!assistant) return { text: "AI is offline. Use /briefing for live market data." };
    const scope = hash(link.grantId).slice(0, 24);
    const consent = "trial:" + scope;
    if (callback) return respondToButton(link, scope, turn);
    if (text === "/start" || text === "/status" || text === "/trial") {
      return plan(await access.status(link), consent, await help(link));
    }
    if (text.startsWith("/")) {
      return { text: await help(link) };
    }

    if (text.trim().toLowerCase() === "swap") {
      return auto && !auto.terms ? auto.execute(raw, link, legacyAmount) : { text: "Include the amount and coin. No swap sent." };
    }
    void turn.draft?.("Blast AI  ·  Reading your request…");
    return natural(link, text, updateId, scope, raw, turn.draft);
  }

  async function respondToButton(link: TelegramLink, scope: string, turn: ManualRequest): Promise<BotReply> {
    const consent = "trial:" + scope;
    if (turn.text === consent) return plan(await access.activate(link), consent, await help(link));
    const button = quoteAction(turn.text, scope);
    if (!button || !assistant) return { text: "Use /status for a fresh menu." };
    const { amount, action } = button;
    if (action === "quote") return liveQuote(link, amount, scope, turn.draft);
    const buttons = quoteButtons(scope, amount);
    if (action === "wallet") {
      const ai = await aiBalance(link);
      const funds = ai?.balanceMist != null ? sui(ai.balanceMist) : "Balance unavailable";
      return { text: "AI wallet  ·  Sui mainnet\n" + funds, buttons };
    }
    const reply = await assistant("What does minimum received mean in a swap quote?", {
      lastCoin: null,
      meter: meter(link),
      draft: turn.draft,
      explain: async () => "Minimum received is the output floor after slippage. A lower output causes the swap to fail. Network gas may still apply.",
    });
    if (reply.kind === "status") return plan(await access.status(link), consent, await help(link));
    return { text: reply.kind === "answer" ? reply.text : "Explanation unavailable.", buttons };
  }

  function meter(link: TelegramLink) {
    return {
      reserve: () => access.reserve(link),
      settle: access.settle,
      release: access.release,
    };
  }

  async function liveQuote(link: TelegramLink, amount: string, scope: string, draft: ManualRequest["draft"]) {
    void draft?.(amount + " SUI  →  " + symbol + "\nChecking the Blast pool…");
    const value = await preview(amount).catch(() => null);
    return value ? quoteCard(value, scope, await available(link)) : {
      text: "No fresh quote available. No swap sent.",
      buttons: quoteButtons(scope, amount),
    };
  }

  async function natural(
    link: TelegramLink,
    text: string,
    updateId: number,
    scope: string,
    raw: unknown,
    draft: ManualRequest["draft"],
  ): Promise<BotReply> {
    const consent = "trial:" + scope;
    const slippage = (auto?.terms ?? legacyTerms).slippageBps / 100;
    const prompt = buyPrompt(text.trim().replace(/ with (?:max )?(\d+(?:\.\d+)?)% slippage[?!.]?$/i,
      (suffix, requested) => requested === String(slippage) ? "" : suffix));
    if (!assistant) return { text: "AI is offline. Use /briefing for live market data." };
    const intent = await assistant(prompt, {
      lastCoin: null,
      meter: meter(link),
    });
    if (intent.kind === "status") {
      return plan(await access.status(link), consent, await help(link));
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
      return { text: await help(link) };
    }
    if (!isAutoAmount(intent.amount) ||
        intent.query.toUpperCase() !== symbol.toUpperCase()) return { text: reviewOnly };

    // No model, preview, callback or old approval can authorize a different order.
    if (auto?.terms && swapAmount(text, symbol, auto.terms.maxAmount) === intent.amount) {
      void draft?.(intent.amount + " SUI  →  " + symbol + "\nVerifying the AI wallet and live quote…");
      const reply = await auto.execute(raw, link, intent.amount);
      return { ...reply, buttons: [[{ text: "AI wallet", data: "wallet:" + scope + ":" + intent.amount }]] };
    }
    if (configured || intent.amount !== legacyAmount || /\bpreview\b/i.test(prompt))
      return liveQuote(link, intent.amount, scope, draft);

    const estimate = await quote();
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

  async function aiBalance(link: TelegramLink) {
    if (!auto) return wallet.read(link);
    const address = await auto.currentWallet(link).catch(() => null);
    if (!address) return null;
    const funds = await balance(address).catch(() => null);
    return { balanceMist: funds?.total ?? null };
  }

  async function briefing(link: TelegramLink, withQuote: boolean) {
    const [main, ai, estimate] = await Promise.all([
      balance(link.address).catch(() => null),
      aiBalance(link),
      withQuote ? preview((auto?.terms ?? legacyTerms).maxAmount).catch(() => null) : null,
    ]);
    const funds = ai?.balanceMist != null ? sui(ai.balanceMist) : "Refresh on Blast · " + page;
    const lines = [
      "Main wallet · " + (main ? balanceText(main) : "Balance unavailable"),
      "AI wallet · " + funds,
    ];
    if (withQuote) {
      lines.push(estimate ? quoteText(estimate, symbol, auto?.terms) : symbol + " quote unavailable.");
    }
    return { text: lines.join("\n\n") };
  }
}

function quoteText(value: Awaited<ReturnType<ReturnType<typeof createOwnerBuy>["quote"]>>, symbol: string, terms: AutoTerms = legacyTerms) {
  if (value.symbol !== symbol || value.amount !== terms.maxAmount || value.slippageBps !== terms.slippageBps) {
    throw new OwnerBotError("telegram_owner_target_mismatch");
  }
  return [
    value.amount + " SUI → about " + value.output + " " + symbol,
    "Minimum " + value.minimum + " " + symbol + " · Max slippage " + value.slippageBps / 100 + "%",
    "Fee " + value.fee + " · Gas budget " + sui(value.gasBudgetMist),
    "Checkpoint " + value.checkpoint + " · " + value.asOf,
  ].join("\n");
}

function ownerHelp(symbol: string, auto: Awaited<ReturnType<typeof armOwnerAuto>>) {
  const limits = auto?.terms ?? legacyTerms;
  const until = auto && Number.isFinite(auto.expiresAtMs)
    ? " until " + new Date(auto.expiresAtMs).toISOString().slice(11, 16) + " UTC" : "";
  const command = auto?.terms
    ? (auto.terms.repeat
      ? "Auto · Up to " + limits.maxAmount + " SUI per order" + until + "."
      : "Auto · One order up to " + limits.maxAmount + " SUI.") + " Type swap <amount> SUI to " + symbol
    : "“swap” executes one " + symbol + " buy for " + legacyAmount + " SUI.";
  return [
    `/briefing · Balances and live ${symbol} quote`,
    "/status · AI trial",
    auto
      ? command + "\nMax slippage " + limits.slippageBps / 100 + "% · Gas up to " + sui(limits.gasBudgetMist)
      : `Try “Buy ${legacyAmount} SUI of ${symbol}”. Review and sign on Blast.`,
    auto ? "/disconnect stops the bot. Turn off Auto on Blast to revoke wallet access." : "/disconnect · Remove access",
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
