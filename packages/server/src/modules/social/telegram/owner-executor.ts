import { createHash } from "node:crypto";
import type { Pool } from "pg";

import { autoConfig, maxAutoLifetimeMs, sameTerms } from "./auto-config.ts";
import type { BotReply } from "./bot.ts";
import { supportsDirectSwap } from "./chat/intent.ts";
import type { TelegramConfig } from "./config.ts";
import { TradeRefusal } from "./execution-review.ts";
import { autoBuyCommand, matchesAutoBuy } from "./owner-auto.ts";
import { createOwnerBuy, type OwnerBuyIntent } from "./owner-buy.ts";
import { createOwnerBuyStore } from "./owner-store.ts";
import { authorizationKey, createPrivyTransport } from "./privy-sui.ts";
import type { TelegramLink } from "./store.ts";
import { createWalletProjection } from "./wallet/projection.ts";
import { createProvider, externalId } from "./wallet/provider.ts";

type Environment = Readonly<Record<string, string | undefined>>;

function refuse(): never {
  throw new TradeRefusal("Offline Auto unavailable.");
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
      grant.address === initial.address || grant.expiresAtMs <= Date.now() ||
      grant.expiresAtMs - Date.now() > maxAutoLifetimeMs ||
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
  const { address, expiresAtMs } = grant;
  const identity = () => provider.resolveAutoIdentity(externalId(owner.accountId), did, owner.address, grant);
  const wallet = await identity();
  if (!wallet || wallet.address !== address || !await active(owner)) refuse();
  const { walletId, key } = wallet;
  const startedAtMs = Date.now();
  let attempted = false;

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
    if (attempted) return { text: "Auto stopped after one attempt. Check your last receipt." };
    if (Date.now() >= expiresAtMs) return { text: "Auto expired. No trade." };
    attempted = true;
    const deadline = Math.min(order.sentAtMs + 30_000, expiresAtMs);
    let digest: string | undefined;
    let claiming = false;
    try {
      // Refresh provider ownership without relying on a browser heartbeat.
      if (!await verify(deadline)) refuse();
      const publish = await projection.begin(owner);
      if (!publish || !await publish(ownerDid, address)) refuse();
      const buy = createOwnerBuy(baseUrl, target, "auto", order.amount, mandate.terms);
      const quote = await buy.quote();
      if (!matchesAutoBuy(quote, mandate, order.amount)) refuse();
      const request = await store.requestForAuto(owner, order.updateId, address);
      if (!request) refuse();
      const intent: OwnerBuyIntent = {
        ...(mandate.terms && { terms: mandate.terms }),
        approved: true, id: request.id, walletId, walletAddress: address, mainAddress: owner.address,
        launchId: quote.launchId, coinType: quote.coinType, amount: quote.amount, output: quote.output,
        minimum: quote.minimum, slippageBps: quote.slippageBps, expiresAtMs: deadline,
      };
      const prepared = await buy.prepare(intent);
      digest = prepared.digest;
      if (!await store.prepare(owner, intent, digest)) refuse();
      const signer = transactionSigner(walletId, key, signingKey, async () => {
        if (!await verify(deadline)) return false;
        const saved = await store.prepared(owner, request.id);
        return saved?.digest === prepared.digest && saved.intent.walletAddress === address &&
          saved.intent.walletId === walletId && saved.intent.amount === order.amount &&
          sameTerms(saved.intent.terms, mandate.terms) && Date.now() < deadline;
      });
      const signed = await signer.signTransaction(Buffer.from(prepared.bytes, "base64"));
      const result = await buy.submit(intent, digest, signed.signature, async (rebuilt) => {
        if (rebuilt !== prepared.digest || !await verify(deadline)) return false;
        claiming = true;
        return store.claim(owner, request.id, rebuilt, deadline);
      }, deadline);
      if (result.status === "confirmed") {
        return {
          text: [
            "✓  Swap confirmed · Sui mainnet",
            "",
            result.receipt.amount + " SUI → " + result.receipt.output + " " + buy.symbol,
            "AI wallet · Checkpoint " + result.receipt.checkpoint,
            "",
            "https://suiscan.xyz/mainnet/tx/" + digest,
          ].join("\n"),
        };
      }
      if (result.status === "submitted") return { text: "Submitted. Confirmation pending. Do not retry.\n" + digest };
      return { text: "Buy failed. Auto stopped.\n" + digest };
    } catch {
      return { text: claiming && digest
        ? "Buy status uncertain. Do not retry. Check this digest.\n" + digest
        : "Auto stopped before submission. No trade was sent." };
    }
  }

  async function ready(link: TelegramLink) {
    return !attempted && !!await currentWallet(link) && !await store.submittedDigest(link) && !attempted;
  }

  return { execute, currentWallet, ready, startedAtMs, expiresAtMs, terms: grant.terms };
}
