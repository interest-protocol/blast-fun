import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { SUI_DECIMALS } from "@mysten/sui/utils";

import { exactText } from "@blast/core/lib/exact-amount.ts";
import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { autocommitRead } from "@blast/core/modules/database/transaction.ts";
import { mainnetNodeUrl } from "@blast/core/modules/presale/deployment/node.ts";
import { socialRequestIdSchema } from "@blast/core/modules/social/contracts/primitives.ts";
import { createAssistant, type Plan } from "./assistant.ts";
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
import { createOwnerBuyStore } from "./owner-store.ts";
import type { PlannerKey } from "./provider-planner.ts";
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

  const botId = config.clientId;
  const ownerAccountId = config.ownerAccountId;
  const ownerDid = config.ownerDid;
  const { quote, symbol } = createOwnerBuy(baseUrl, config.ownerBuy);
  const direct = await ownerProvider(env, ownerAccountId);
  const assistant = direct ? null : createAssistant(env);
  const help = ownerHelp(symbol, !!direct);
  const reviewOnly = `Only 0.001 SUI of ${symbol} at 0.5% max slippage is available for review.`;
  const bot = telegramTransport(token, signal);
  await bot.check(config);
  const store = createTelegramStore(pool, botId);
  const { ownerDid: linkedDid } = createManualStore(pool, botId);
  const { request } = createOwnerBuyStore(pool, botId, config);
  const hosted = assistant ? { assistant, access: createTrialStore(pool, botId, invites) } : null;
  const balance = createTelegramBalanceReader(baseUrl);
  const projection = createWalletProjectionReader(pool, botId);
  const wallet = createBotWalletReader(projection, balance);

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

  // Telegram timestamps have second precision. Reject the entire switch second
  // so a queued prompt never crosses between hosted and direct billing.
  const billingStarted = Math.floor(Date.now() / 1000);
  function handler(updateId: number, date = 0) {
    return createTelegramHandler({
      botId,
      store: ownerStore,
      balance,
      send: bot.send,
      answerCallbackQuery: bot.answerCallbackQuery,
      manual: (turn) => date <= billingStarted && !turn.callback && !turn.text.startsWith("/")
        ? Promise.resolve({ text: "AI restarted. Check /status and resend your request." })
        : respond(turn, updateId),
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
    await handler(event.update_id, "message" in event ? event.message.date : 0)(event, overflow);
  };
  handle.inspect = handler(0).inspect;
  await bot.poll(handle, store.cleanup, 2);

  async function respond(turn: ManualRequest, updateId: number): Promise<BotReply> {
    const { link, callback, text } = turn;
    if (!link) {
      return reconnect;
    }
    if (text === "/briefing" || text === "/balance") {
      return briefing(link, text === "/briefing");
    }
    const prompt = text.trim().replace(/ with (?:max )?0\.5% slippage[?!.]?$/i, "");
    const status = text === "/start" || text === "/status" || text === "/trial";

    if (direct) return directReply(direct, link, turn, updateId, status, prompt);

    if (!hosted) return { text: "AI is offline. Use /briefing for live market data." };
    const { access } = hosted;
    const consent = "trial:" + hash(link.grantId).slice(0, 24);
    if (callback) {
      if (text !== consent) {
        return { text: "Use /status for a fresh invitation." };
      }
      return plan(await access.activate(link), consent, help);
    }
    if (status) return plan(await access.status(link), consent, help);
    if (text.startsWith("/")) return { text: help };

    const intent = await hosted.assistant(prompt, {
      lastCoin: null,
      meter: {
        reserve: () => access.reserve(link),
        settle: access.settle,
        release: access.release,
      },
    });
    if (intent.kind === "status") return plan(await access.status(link), consent, help);
    if (intent.kind === "answer") return { text: help };
    return natural(link, prompt, updateId, intent);
  }

  async function directReply(
    direct: OwnerProvider,
    link: TelegramLink,
    { callback, text }: ManualRequest,
    updateId: number,
    status: boolean,
    prompt: string,
  ): Promise<BotReply> {
    if (
      direct.kind === "paused" ||
      direct.accountId !== link.accountId ||
      direct.grantId !== link.grantId
    ) {
      return {
        text: "Direct AI paused for this link. Blast credits are off. Use /briefing or /balance.",
      };
    }
    const billing = { text: direct.billing + "\n\n" + help };
    // Old trial buttons cannot activate access or trigger a provider call.
    if (callback || status) return billing;
    if (text.startsWith("/")) return { text: help };
    if (!(await projection.address(link))) {
      return { text: "Create or refresh your AI wallet before using your key.\n" + page };
    }
    // Re-read the exact live grant, wallet membership and Privy DID before sending any text.
    if (!(await verified(link)) || signal.aborted) return reconnect;
    const intent = await direct.plan(prompt);
    if (intent.kind === "status") return billing;
    return natural(link, prompt, updateId, intent);
  }

  async function natural(
    link: TelegramLink,
    prompt: string,
    updateId: number,
    intent: Plan,
  ): Promise<BotReply> {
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

function ownerHelp(symbol: string, direct: boolean) {
  return [
    `/briefing · Balances and live ${symbol} quote`,
    direct ? "/status · Provider billing" : "/status · AI trial",
    `Try “Buy 0.001 SUI of ${symbol}”. Review and sign on Blast.`,
    "/disconnect · Remove access",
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

type OwnerProvider =
  | { kind: "paused" }
  | {
      kind: "direct";
      accountId: string;
      grantId: string;
      billing: string;
      plan(prompt: string): Promise<Plan>;
    };

// Only a completely absent configuration selects Blast billing. A bad key or
// stale grant leaves manual commands and /disconnect available without a meter.
async function ownerProvider(
  env: Readonly<Record<string, string | undefined>>,
  owner: string,
): Promise<OwnerProvider | null> {
  const provider = env.BLAST_TELEGRAM_AI_PROVIDER;
  const apiKey = env.BLAST_TELEGRAM_PROVIDER_KEY;
  const accountId = env.BLAST_TELEGRAM_PROVIDER_ACCOUNT_ID;
  const grantId = env.BLAST_TELEGRAM_PROVIDER_GRANT_ID;
  if ([provider, apiKey, accountId, grantId].every((value) => value === undefined)) return null;
  if (
    (provider !== "anthropic" && provider !== "openai" && provider !== "openrouter") ||
    !apiKey ||
    accountId !== owner ||
    !grantId ||
    !socialRequestIdSchema.safeParse(grantId).success
  ) {
    return { kind: "paused" };
  }

  const key: PlannerKey = { provider, apiKey };
  const planner = await import("./provider-planner.ts").catch(() => null);
  if (!planner?.matchesProvider(key)) return { kind: "paused" };
  const name = { anthropic: "Anthropic", openai: "OpenAI", openrouter: "OpenRouter" }[provider];
  return {
    kind: "direct",
    accountId,
    grantId,
    billing: `Your ${name} key · ${name} may charge you. No Blast trial tokens or credits are used.`,
    plan: (prompt) => planner.planWithKey(key, prompt),
  };
}
