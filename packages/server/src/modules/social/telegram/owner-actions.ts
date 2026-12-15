import { z } from "zod";

import {
  socialDigestSchema,
  socialRequestIdSchema,
} from "@blast/core/modules/social/contracts/primitives.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { TradeRefusal } from "./execution-review.ts";
import type { createOwnerBuy, OwnerBuyIntent } from "./owner-buy.ts";
import type { createOwnerBuyStore } from "./owner-store.ts";
import type { TelegramLink } from "./store.ts";
import { externalId } from "./wallet/provider.ts";

const buyDigest = z.string().max(44).pipe(socialDigestSchema);
export const reviewOwnerBuy = z.strictObject({ action: z.literal("review_owner_buy") });
export const checkOwnerBuy = z.strictObject({
  action: z.literal("check_owner_buy"),
  id: socialRequestIdSchema,
  digest: buyDigest,
  grantId: socialRequestIdSchema,
});
export const submitOwnerBuy = z.strictObject({
  action: z.literal("submit_owner_buy"),
  id: socialRequestIdSchema,
  digest: buyDigest,
  signature: z.string().regex(/^[A-Za-z0-9+/]{130}==$/),
});
export const ownerBuyReceipt = z.strictObject({
  action: z.literal("owner_buy_receipt"),
  digest: buyDigest,
});

type Input =
  | z.infer<typeof reviewOwnerBuy>
  | z.infer<typeof checkOwnerBuy>
  | z.infer<typeof submitOwnerBuy>
  | z.infer<typeof ownerBuyReceipt>;
type Owner = Readonly<{
  did: string;
  link: TelegramLink;
  tokenExpiresAtMs: number;
  recover(): Promise<{ address: string; walletId: string }>;
}>;

export function createOwnerActions(
  buy: ReturnType<typeof createOwnerBuy>,
  store: ReturnType<typeof createOwnerBuyStore>,
  invites: ReadonlySet<string>,
  reconcileLargerBuy: ReturnType<typeof createOwnerBuy>["reconcile"],
) {
  async function review({ did, link, recover, tokenExpiresAtMs }: Owner) {
    const request = await store.pending(link);
    if (!request) throw new SocialRouteError("invalid_request");
    const { address, walletId } = await recover();
    const quote = await buy.quote();
    const intent: OwnerBuyIntent = {
      id: request.id,
      approved: true,
      walletId,
      walletAddress: address,
      mainAddress: link.address,
      coinType: quote.coinType,
      launchId: quote.launchId,
      amount: quote.amount,
      output: quote.output,
      minimum: quote.minimum,
      slippageBps: quote.slippageBps,
      expiresAtMs: Math.min(tokenExpiresAtMs, Date.now() + 60_000),
    };
    const { bytes, digest } = await buy.prepare(intent);
    if (Date.now() >= tokenExpiresAtMs) throw new SocialRouteError("unauthorized");
    if (!(await store.prepare(link, intent, digest))) throw new SocialRouteError("invalid_request");
    return {
      userId: did,
      accountId: link.accountId,
      grantId: link.grantId,
      telegramId: link.telegramId,
      mainAddress: link.address,
      address,
      walletId,
      externalId: externalId(link.accountId),
      network: "sui:mainnet",
      transactionBytes: bytes,
      digest,
      expiresAtMs: intent.expiresAtMs,
      id: intent.id,
      quote,
    };
  }

  async function check(
    { link, recover, tokenExpiresAtMs }: Owner,
    { grantId, id, digest }: z.infer<typeof checkOwnerBuy>,
  ) {
    if (link.grantId !== grantId || (await store.prepared(link, id))?.digest !== digest)
      throw new SocialRouteError("invalid_request");
    const { walletId, address } = await recover();
    // A revoke, newer Telegram request or submission can win during the Privy lookup.
    const current = await store.prepared(link, id);
    const now = Date.now();
    if (now >= tokenExpiresAtMs) throw new SocialRouteError("unauthorized");
    if (!current || current.digest !== digest) throw new SocialRouteError("invalid_request");
    const { intent } = current;
    if (
      intent.id !== id ||
      intent.mainAddress !== link.address ||
      intent.walletId !== walletId ||
      intent.walletAddress !== address ||
      !Number.isSafeInteger(intent.expiresAtMs) ||
      intent.expiresAtMs <= now
    ) throw new SocialRouteError("invalid_request");
    return { valid: true, walletId, address, expiresAtMs: intent.expiresAtMs };
  }

  async function submit(
    { link, recover, tokenExpiresAtMs }: Owner,
    input: z.infer<typeof submitOwnerBuy>,
  ) {
    const saved = await store.prepared(link, input.id);
    if (!saved || saved.digest !== input.digest || saved.intent.id !== input.id ||
        saved.intent.mainAddress !== link.address)
      throw new SocialRouteError("invalid_request");
    const { intent, digest } = saved;
    async function claim(rebuilt: string) {
      // Recheck identity after rebuilding and verifying the owner's signature.
      // The store then consumes this exact live grant and digest atomically.
      const wallet = await recover();
      if (wallet.address !== intent.walletAddress || wallet.walletId !== intent.walletId ||
          rebuilt !== digest || Date.now() >= tokenExpiresAtMs) return false;
      return store.claim(link, intent.id, digest, tokenExpiresAtMs);
    }
    const result = await buy.submit(intent, digest, input.signature, claim, tokenExpiresAtMs);
    return { digest: result.digest, status: result.status };
  }

  async function receipt({ link, recover, tokenExpiresAtMs }: Owner, digest: string) {
    const saved = await store.receipt(link, digest);
    if (!saved || saved.digest !== digest || saved.intent.mainAddress !== link.address)
      throw new SocialRouteError("invalid_request");
    const wallet = await recover();
    if (wallet.address !== saved.intent.walletAddress || wallet.walletId !== saved.intent.walletId)
      throw new SocialRouteError("blast_wallet_missing");

    // Only look up the recorded digest. Never rebuild or submit on a missing receipt.
    const reconcile = saved.intent.amount === "0.01" ? reconcileLargerBuy : buy.reconcile;
    const result = await reconcile(saved.intent, digest);
    const current = await store.receipt(link, digest);
    if (Date.now() >= tokenExpiresAtMs) throw new SocialRouteError("unauthorized");
    if (result.digest !== digest || current?.intent.id !== saved.intent.id)
      throw new SocialRouteError("invalid_request");
    return { digest, status: result.status };
  }

  function enabled(link: TelegramLink) {
    return invites.size === 1 && invites.has(link.telegramId);
  }

  async function run(owner: Owner, input: Input) {
    if (!enabled(owner.link)) throw new SocialRouteError("not_found");
    if (!Number.isSafeInteger(owner.tokenExpiresAtMs) || owner.tokenExpiresAtMs <= Date.now())
      throw new SocialRouteError("unauthorized");
    try {
      if (input.action === "review_owner_buy") return await review(owner);
      if (input.action === "check_owner_buy") return await check(owner, input);
      if (input.action === "owner_buy_receipt") return await receipt(owner, input.digest);
      return await submit(owner, input);
    } catch (error) {
      if (error instanceof TradeRefusal) throw new SocialRouteError("invalid_request");
      throw error;
    }
  }

  return { enabled, run, submittedDigest: store.submittedDigest };
}
