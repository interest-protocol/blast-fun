import { createHash } from "node:crypto";
import type { Pool } from "pg";

import { PrivyAdapterError } from "@blast/core/lib/privy-adapter/errors.ts";
import { autoConfig, maxAutoLifetimeMs, sameTerms } from "./auto-config.ts";
import type { BotReply } from "./bot.ts";
import { supportsDirectSwap } from "./chat/intent.ts";
import type { TelegramConfig } from "./config.ts";
import type { Outcome } from "./execution-receipt.ts";
import { TradeRefusal } from "./execution-review.ts";
import { autoBuyCommand, matchesAutoBuy } from "./owner-auto.ts";
import { createOwnerBuy, type OwnerBuyIntent } from "./owner-buy.ts";
import { createOwnerBuyStore } from "./owner-store.ts";
import { authorizationKey, createPrivyTransport, SigningRequestError } from "./privy-sui.ts";
import type { TelegramLink } from "./store.ts";
import { createWalletProjection } from "./wallet/projection.ts";
import { createProvider, externalId } from "./wallet/provider.ts";

type Environment = Readonly<Record<string, string | undefined>>;

function refuse(): never {
  throw new TradeRefusal("Offline Auto unavailable.");
}

function orderReply(result: Outcome, digest: string, symbol: string): BotReply {
  if (result.status === "confirmed") {
    return {
      text: [
        "✓  Swap confirmed · Sui mainnet",
        "",
        result.receipt.amount + " SUI → " + result.receipt.output + " " + symbol,
        "AI wallet · Checkpoint " + result.receipt.checkpoint,
        "",
        "https://suiscan.xyz/mainnet/tx/" + digest,
      ].join("\n"),
    };
  }
  if (result.status === "submitted") return { text: "Submitted. Confirmation pending. Do not retry.\n" + digest };
  if (!result.checkpoint) return { text: "Order expired before broadcast. No transaction was submitted." };
  return { text: "Buy failed on Sui. Network fees may apply.\n" + digest };
}

function failureReply(stage: string, error: unknown): BotReply {
  const detail = error instanceof SigningRequestError ? " (" + error.reason + ")"
    : error instanceof PrivyAdapterError ? " (" + error.code + ")" : "";
  return { text: stage + " failed" + detail + ". No transaction was submitted." };
}

// Only the dedicated owner worker can arm this pilot. The UI, agent and
// approval records never supply transaction bytes or a signing destination.
export async function armOwnerAuto(
  pool: Pool,
  env: Environment,
  config: TelegramConfig,
  baseUrl: string,
  initial: TelegramLink | null,
  active: (link: TelegramLink) => Promise<boolean>,
) {
  const grant = autoConfig(env);
  const secret = env.BLAST_TELEGRAM_AUTO_KEY;
  if (!secret && !env.BLAST_TELEGRAM_AUTO_CONFIG) return null;
  const did = config.ownerDid;
  const client = createPrivyTransport(env);
  const appId = env.PRIVY_APP_ID;
  const appSecret = env.PRIVY_APP_SECRET;
  if (!initial || !grant || !client || !appId || !appSecret || !secret || !did ||
      (grant.terms && !supportsDirectSwap(grant.coinType.split("::")[2])) ||
      !config.ownerBuy || grant.coinType !== config.ownerBuy.coinType ||
      grant.launchId !== config.ownerBuy.launchId || config.ownerAccountId !== initial.accountId ||
      initial.telegramId !== env.BLAST_TELEGRAM_TRIAL_IDS?.trim() ||
      grant.address === initial.address ||
      (grant.supervised && env.BLAST_TELEGRAM_WEB_ORIGIN !== "https://dev.blast.fun") ||
      (grant.expiresAtMs !== null && (grant.expiresAtMs <= Date.now() ||
        grant.expiresAtMs - Date.now() > maxAutoLifetimeMs)) ||
      createHash("sha256").update(initial.grantId).digest("hex") !== grant.grantHash) refuse();

  const ownerDid = did;
  const { transactionSigner } = client;
  const signingKey = authorizationKey(secret);
  const provider = createProvider({ appId, appSecret });
  const projection = createWalletProjection(pool, config.clientId);
  const target = config.ownerBuy;
  const store = createOwnerBuyStore(pool, config.clientId, config, grant);
  const mandate = grant;
  const owner = initial;
  const { address } = grant;
  const expiresAtMs = grant.expiresAtMs ?? Infinity;
  const identity = () => provider.resolveAutoIdentity(externalId(owner.accountId), did, owner.address, grant);
  const wallet = await identity();
  if (!wallet || wallet.address !== address || !await active(owner)) refuse();
  const { walletId, key } = wallet;
  const startedAtMs = Date.now();
  let busy = false;

  async function verify(deadline: number) {
    if (Date.now() >= deadline) return false;
    const live = await identity();
    return live?.address === address && live.walletId === walletId &&
      await active(owner) && Date.now() < deadline;
  }

  async function currentWallet(link: TelegramLink) {
    if (link.grantId !== owner.grantId || link.accountId !== owner.accountId ||
        link.telegramId !== owner.telegramId || link.address !== owner.address ||
        !await verify(expiresAtMs)) return null;
    return address;
  }

  async function execute(update: unknown, link: TelegramLink, requested: string): Promise<BotReply> {
    const order = autoBuyCommand(update, link, startedAtMs, mandate);
    if (!order || order.amount !== requested || link.accountId !== owner.accountId || link.address !== owner.address ||
        link.telegramId !== owner.telegramId || link.grantId !== owner.grantId) {
      return { text: "No trade. Auto accepts only a fresh direct message for the configured buy." };
    }
    if (busy) return { text: "A swap is already in progress. This message did not place another order." };
    if (Date.now() >= expiresAtMs) return { text: "Auto expired. No trade." };
    busy = true;
    let stage = "Wallet check";
    const deadline = Math.min(order.sentAtMs + 30_000, expiresAtMs);
    let digest: string | undefined;
    let claimed = false;
    try {
      // Refresh provider ownership without relying on a browser heartbeat.
      if (!await verify(deadline)) refuse();
      if (!await store.canRequestAuto(owner)) return { text: "The last order was already submitted. Check its receipt." };
      const publish = await projection.begin(owner);
      if (!publish || !await publish(ownerDid, address)) refuse();
      stage = "Live quote";
      const buy = createOwnerBuy(baseUrl, target, "auto", order.amount, mandate.terms);
      const quote = await buy.quote();
      if (!matchesAutoBuy(quote, mandate, order.amount)) refuse();
      stage = "Order registration";
      const request = await store.requestForAuto(owner, order.updateId, address);
      if (!request) refuse();
      const intent: OwnerBuyIntent = {
        ...(mandate.terms && { terms: mandate.terms }),
        approved: true, id: request.id, walletId, walletAddress: address, mainAddress: owner.address,
        launchId: quote.launchId, coinType: quote.coinType, amount: quote.amount, output: quote.output,
        minimum: quote.minimum, slippageBps: quote.slippageBps, expiresAtMs: deadline,
      };
      stage = "Transaction preparation";
      const prepared = await buy.prepare(intent);
      digest = prepared.digest;
      if (!await store.prepare(owner, intent, digest)) refuse();
      stage = "Order verification";
      const signer = transactionSigner(walletId, key, signingKey, async () => {
        if (!await verify(deadline)) return false;
        const saved = await store.prepared(owner, request.id);
        const authorized = saved?.digest === prepared.digest && saved.intent.walletAddress === address &&
          saved.intent.walletId === walletId && saved.intent.amount === order.amount &&
          sameTerms(saved.intent.terms, mandate.terms) && Date.now() < deadline;
        if (authorized) stage = "Privy signing";
        return authorized;
      });
      const signed = await signer.signTransaction(Buffer.from(prepared.bytes, "base64"));
      stage = "Signed order verification";
      const result = await buy.submit(intent, digest, signed.signature, async (rebuilt) => {
        if (rebuilt !== prepared.digest || !await verify(deadline)) return false;
        stage = "Order claim";
        claimed = await store.claim(owner, request.id, rebuilt, deadline);
        return claimed;
      }, deadline);
      return orderReply(result, digest, buy.symbol);
    } catch (error) {
      if (claimed && digest) return { text: "Buy status uncertain. Do not retry. Check this digest.\n" + digest };
      return failureReply(stage, error);
    } finally {
      // Only a persisted submission consumes a one-order grant. Never retry
      // automatically. A new order needs its own fresh Telegram update.
      busy = false;
    }
  }

  async function ready(link: TelegramLink) {
    return !busy && !!await currentWallet(link) && await store.canRequestAuto(link) && !busy;
  }

  return { execute, currentWallet, ready, startedAtMs, expiresAtMs, terms: grant.terms };
}
