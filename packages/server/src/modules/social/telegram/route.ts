import { z } from "zod";

import {
  socialAddressSchema,
  socialRequestIdSchema,
} from "@blast/core/modules/social/contracts/primitives.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import {
  isSameOriginRequest,
  readSocialJsonWithSchema,
  type SocialRequestContext,
  type SocialRouteKit,
} from "@blast/server/modules/social/route-kit/route.ts";
import type { createAiWallet } from "./wallet/index.ts";
import type { TelegramConfig } from "./config.ts";
import type { BotWallet, ManualStore } from "./manual-store.ts";
import {
  checkOwnerBuy,
  ownerBuyReceipt,
  reviewOwnerBuy,
  submitOwnerBuy,
  type createOwnerActions,
} from "./owner-actions.ts";
import type { TelegramLink, TelegramStore } from "./store.ts";

const walletId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

const createWallet = z.strictObject({
  action: z.literal("create_ai_wallet"),
  grantId: socialRequestIdSchema,
  telegramId: z.string().regex(/^[1-9][0-9]{0,15}$/),
  approved: z.literal(true),
});

const actionSchema = z.discriminatedUnion("action", [
  createWallet,
  reviewOwnerBuy,
  checkOwnerBuy,
  submitOwnerBuy,
  ownerBuyReceipt,
  z.strictObject({ action: z.literal("recover_ai_wallet") }),
  z.strictObject({ action: z.literal("start"), address: socialAddressSchema }),
  z.strictObject({
    action: z.literal("confirm"),
    challenge: socialRequestIdSchema,
    code: z.string().regex(/^[0-9a-f]{16}$/),
    approved: z.literal(true),
  }),
  z.strictObject({
    action: z.literal("cancel"),
    challenge: socialRequestIdSchema,
  }),
  z.strictObject({
    action: z.literal("disconnect"),
    grantId: socialRequestIdSchema,
  }),
  z.strictObject({
    action: z.literal("enable"),
    grantId: socialRequestIdSchema,
    walletId,
    telegramId: z.string().regex(/^[1-9][0-9]{0,15}$/),
    approved: z.literal(true),
  }),
  z.strictObject({
    action: z.literal("disable"),
    grantId: socialRequestIdSchema,
    walletId,
  }),
]);

type Manual = Readonly<{
  privy: Readonly<{
    signerId: string | null;
    policyId: string | null;
    wallets(
      did: string,
    ): Promise<readonly (BotWallet & { delegated: boolean; otherSigners: boolean })[]>;
  }>;
  store(botId: string): Pick<ManualStore, "wallets" | "enable" | "disable">;
}>;

type RouteDependencies = Readonly<{
  manual?: Manual;
  aiWallet?: ReturnType<typeof createAiWallet>;
  ownerBuy?: ReturnType<typeof createOwnerActions>;
  canProvision?(botId: string, link: TelegramLink): Promise<boolean>;
  kit: SocialRouteKit;
  config(): TelegramConfig | null;
  resolveAccount(did: string): Promise<Readonly<{ account_id: string }> | null>;
  store(
    botId: string,
  ): Pick<TelegramStore, "start" | "confirm" | "cancelPending" | "byAccount" | "revoke">;
  resolveWallet(did: string, fresh: boolean): Promise<string | null>;
  member(accountId: string, address: string, did: string): Promise<boolean>;
}>;

/** Only Privy can supply wallet identities. Refuse ambiguous IDs or a missing primary wallet. */
async function ownedWallets(manual: Manual, did: string, link: TelegramLink) {
  const wallets = await manual.privy.wallets(did);
  if (
    !wallets.some((wallet) => wallet.address === link.address) ||
    new Set(wallets.map((wallet) => wallet.walletId)).size !== wallets.length ||
    new Set(wallets.map((wallet) => wallet.address)).size !== wallets.length
  ) {
    throw new SocialRouteError("blast_wallet_missing");
  }
  return wallets;
}

const spec = { auth: "account", account: "none", cache: "private" } as const;

export function createSocialTelegramRoute(deps: RouteDependencies) {
  async function owner({ caller, request }: SocialRequestContext) {
    if (caller?.kind !== "privy") throw new SocialRouteError("unauthorized");
    const url = new URL(request.url);
    if (url.search) throw new SocialRouteError("invalid_request");
    if (request.method === "POST" && !isSameOriginRequest(request, url.origin))
      throw new SocialRouteError("origin_invalid");
    const config = deps.config();
    if (!config) throw new SocialRouteError("not_found");
    const { clientId, botUsername } = config;
    const did = caller.did;
    const account = await deps.resolveAccount(did);
    if (!account) throw new SocialRouteError("account_required");
    const accountId = account.account_id;
    const isPilotOwner =
      !!config.ownerAccountId && !!config.ownerDid &&
      accountId === config.ownerAccountId && did === config.ownerDid;
    const store = deps.store(clientId);
    async function wallet(fresh: boolean) {
      const address = await deps.resolveWallet(did, fresh);
      if (!address || !(await deps.member(accountId, address, did)))
        throw new SocialRouteError("blast_wallet_missing");
      return address;
    }
    return { clientId, botUsername, accountId, store, wallet, did, isPilotOwner };
  }

  type Owner = Awaited<ReturnType<typeof owner>>;

  async function startLink({ wallet, accountId, store }: Owner, address: string) {
    if (address !== (await wallet(false))) throw new SocialRouteError("invalid_request");
    return { challenge: await store.start(accountId, address) };
  }

  async function aiStatus(current: Owner, link: TelegramLink | null) {
    const wallet = deps.aiWallet;
    if (!wallet) return;
    if (wallet.offlineAuto) {
      const { accountId, did } = current;
      const main = await current.wallet(true);
      const auto = wallet.offlineAuto(accountId, did, main);
      if (!auto) return;
      const status = await auto.read(link);
      return (await deps.member(accountId, main, did)) ? status : undefined;
    }
    if (!link || !(await deps.member(current.accountId, link.address, current.did))) return;
    const aiWallet = await wallet.read(link, current.did);
    if (aiWallet?.address === link.address) return;
    if (!aiWallet && !(await deps.canProvision?.(current.clientId, link))) return;
    return { aiWallet, offlineAuto: undefined };
  }

  function ownerStatus(ai: Awaited<ReturnType<typeof aiStatus>>, canBuy: boolean) {
    const offline = ai?.offlineAuto;
    const revokeOnly = offline && (offline.revokeOnly || (offline.expiresAtMs !== null && offline.expiresAtMs <= Date.now()));
    const visible = offline && (offline.enabled || !revokeOnly);
    return {
      aiWallet: ai?.aiWallet,
      ownerBuyEnabled: canBuy && !offline?.enabled ? true : undefined,
      offlineAuto: visible ? { ...offline, revokeOnly: revokeOnly || undefined } : undefined,
      // Missing provider data is never proof of a successful removal.
      offlineAutoRemoved: offline && !offline.enabled
        ? { walletId: offline.walletId, address: offline.address }
        : undefined,
    };
  }

  async function provision(current: Owner, input: z.infer<typeof createWallet>) {
    const aiWallet = deps.aiWallet;
    if (!aiWallet) throw new SocialRouteError("not_found");
    const link = await current.store.byAccount(current.accountId);
    if (!link || link.grantId !== input.grantId || link.telegramId !== input.telegramId)
      throw new SocialRouteError("invalid_request");
    if ((await current.wallet(true)) !== link.address)
      throw new SocialRouteError("blast_wallet_missing");
    if (!(await deps.canProvision?.(current.clientId, link)))
      throw new SocialRouteError("unauthorized");
    await aiWallet.create(link, input, current.did);
  }

  async function recover(current: Owner, expectedMain?: string, readOnly = false) {
    if (!deps.aiWallet) throw new SocialRouteError("not_found");
    const { accountId, did } = current;
    const main = await current.wallet(true);
    if (expectedMain !== undefined && main !== expectedMain)
      throw new SocialRouteError("blast_wallet_missing");
    const auto = readOnly && deps.aiWallet.offlineAuto?.(accountId, did, main);
    const target = auto ? await auto.recover() : await deps.aiWallet.recover(accountId, did, main);
    if (!target || target.address === main || !(await deps.member(accountId, main, did)))
      throw new SocialRouteError("blast_wallet_missing");
    return { walletId: target.walletId, address: target.address };
  }

  async function manualStatus(
    manual: Manual,
    { clientId, did, accountId }: Owner,
    link: TelegramLink,
  ) {
    if (!(await deps.member(accountId, link.address, did))) return;
    const { signerId, policyId } = manual.privy;
    const [wallets, enabled] = await Promise.all([
      ownedWallets(manual, did, link),
      manual.store(clientId).wallets(link),
    ]);
    return {
      telegramId: link.telegramId,
      signerId,
      policyId,
      wallets: wallets.map(({ walletId, address, delegated, otherSigners }) => ({
        walletId,
        address,
        delegated,
        otherSigners,
        enabled: enabled.some((saved) => saved.walletId === walletId && saved.address === address),
      })),
    };
  }

  async function disconnect({ accountId, store }: Owner, grantId: string) {
    const link = await store.byAccount(accountId);
    if (link?.grantId !== grantId || !(await store.revoke(link.grantId)))
      throw new SocialRouteError("invalid_request");
  }

  async function changeWallet(
    current: Owner,
    input: Extract<z.infer<typeof actionSchema>, { action: "enable" | "disable" }>,
  ) {
    const { manual } = deps;
    if (!manual) throw new SocialRouteError("not_found");
    const link = await current.store.byAccount(current.accountId);
    if (link?.grantId !== input.grantId) throw new SocialRouteError("invalid_request");
    const grants = manual.store(current.clientId);
    // Revocation only needs the authenticated owner and exact current grant.
    if (input.action === "disable") return grants.disable(link, input.walletId);
    if (link.telegramId !== input.telegramId || !manual.privy.signerId || !manual.privy.policyId)
      return false;
    if ((await current.wallet(true)) !== link.address)
      throw new SocialRouteError("blast_wallet_missing");
    const wallets = await ownedWallets(manual, current.did, link);
    const selected = wallets.find((wallet) => wallet.walletId === input.walletId);
    if (selected?.delegated !== true || selected.otherSigners !== false) return false;
    return grants.enable(link, {
      walletId: selected.walletId,
      address: selected.address,
    });
  }

  type BuyInput = Parameters<NonNullable<RouteDependencies["ownerBuy"]>["run"]>[1];

  function isOwnerAction(input: z.infer<typeof actionSchema>): input is BuyInput {
    return input.action === "review_owner_buy" || input.action === "check_owner_buy" ||
      input.action === "submit_owner_buy" || input.action === "owner_buy_receipt";
  }

  async function runOwnerAction(ctx: SocialRequestContext, current: Owner, input: BuyInput) {
    if (!deps.aiWallet || !deps.ownerBuy) throw new SocialRouteError("not_found");
    const link = await current.store.byAccount(current.accountId);
    if (!link || link.accountId !== current.accountId) throw new SocialRouteError("invalid_request");
    const result = await deps.ownerBuy.run({
      did: current.did,
      tokenExpiresAtMs: ctx.privyTokenExpiresAtMs ?? 0,
      link,
      recover: () => recover(current, link.address, input.action === "owner_buy_receipt"),
    }, input);
    return ctx.json(result);
  }

  return {
    GET: deps.kit.route(
      { ...spec, name: "GET /api/social/telegram", bucket: "social_me_read" },
      async (ctx) => {
        const current = await owner(ctx);
        if (!current.isPilotOwner) throw new SocialRouteError("not_found");
        const { clientId, botUsername, accountId, store, wallet } = current;
        const link = await store.byAccount(accountId);
        // The owner must still be able to disconnect if the wallet disappears or Privy is down.
        const address = link?.address ?? (await wallet(false));
        const manual =
          link && deps.manual
            ? await manualStatus(deps.manual, current, link).catch(() => undefined)
            : undefined;
        const ai = await aiStatus(current, link).catch(() => undefined);
        const ownerBuy = link && ai?.aiWallet && deps.ownerBuy?.enabled(link) ? deps.ownerBuy : null;
        const submittedDigest = ownerBuy && link ? await ownerBuy.submittedDigest(link) : null;
        // Disconnect or relink can finish while Privy is responding, including on failure.
        if ((await store.byAccount(accountId))?.grantId !== link?.grantId)
          throw new SocialRouteError("invalid_request");
        return ctx.json({
          linked: !!link,
          address,
          clientId,
          botUsername,
          grantId: link?.grantId ?? null,
          telegramId: link?.telegramId,
          ownerRecoveryEnabled: deps.aiWallet ? true : undefined,
          submittedDigest: submittedDigest ?? undefined,
          manual,
          ...ownerStatus(ai, !!ownerBuy),
        });
      },
    ),
    POST: deps.kit.route(
      { ...spec, name: "POST /api/social/telegram", bucket: "social_me_read" },
      async (ctx) => {
        const current = await owner(ctx);
        const { accountId, store, wallet } = current;
        const input = await readSocialJsonWithSchema(ctx.request, actionSchema, 16_384);
        if (input.action === "cancel") {
          if (!(await store.cancelPending(accountId, input.challenge)))
            throw new SocialRouteError("invalid_request");
          return ctx.json({ ok: true });
        }
        if (input.action === "disconnect") {
          await disconnect(current, input.grantId);
          return ctx.json({ ok: true });
        }
        // Revocation remains available if the pilot owner changes or is unset.
        if (input.action !== "disable") {
          if (!current.isPilotOwner) throw new SocialRouteError("not_found");
          await ctx.consume("social_account_update");
        }
        if (input.action === "recover_ai_wallet") return ctx.json(await recover(current, undefined, true));
        if (isOwnerAction(input)) return runOwnerAction(ctx, current, input);
        if (input.action === "create_ai_wallet") {
          await provision(current, input);
          return ctx.json({ ok: true });
        }
        if (input.action === "enable" || input.action === "disable") {
          if (!(await changeWallet(current, input))) throw new SocialRouteError("invalid_request");
          return ctx.json({ ok: true });
        }
        if (input.action === "start") return ctx.json(await startLink(current, input.address));
        const confirmed = await store.confirm(
          accountId,
          await wallet(true),
          input.challenge,
          input.code,
        );
        if (!confirmed) throw new SocialRouteError("invalid_request");
        return ctx.json({ ok: true });
      },
    ),
  };
}
