import { z } from "zod";

import { socialAddressSchema, socialRequestIdSchema } from "@blast/core/modules/social/contracts/primitives.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import {
  isSameOriginRequest,
  readSocialJsonWithSchema,
  type SocialRequestContext,
  type SocialRouteKit,
} from "@blast/server/modules/social/route-kit/route.ts";
import type { TelegramStore } from "./store.ts";

const actionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start"), address: socialAddressSchema }),
  z.strictObject({
    action: z.literal("confirm"),
    challenge: socialRequestIdSchema,
    code: z.string().regex(/^[0-9a-f]{16}$/),
    approved: z.literal(true),
  }),
  z.strictObject({ action: z.literal("cancel"), challenge: socialRequestIdSchema }),
  z.strictObject({ action: z.literal("disconnect"), grantId: socialRequestIdSchema }),
]);

type RouteDependencies = Readonly<{
  kit: SocialRouteKit;
  config(): Readonly<{ clientId: string; botUsername: string }> | null;
  resolveAccount(did: string): Promise<Readonly<{ account_id: string }> | null>;
  store(botId: string): Pick<TelegramStore, "start" | "confirm" | "cancelPending" | "byAccount" | "revoke">;
  resolveWallet(did: string, fresh: boolean): Promise<string | null>;
  member(accountId: string, address: string, did: string): Promise<boolean>;
}>;

const spec = { auth: "account", account: "none", cache: "private" } as const;

export function createSocialTelegramRoute(deps: RouteDependencies) {
  async function owner({ caller, request }: SocialRequestContext) {
    if (caller?.kind !== "privy") throw new SocialRouteError("unauthorized");
    const url = new URL(request.url);
    if (url.search) throw new SocialRouteError("invalid_request");
    if (request.method === "POST" && !isSameOriginRequest(request, url.origin)) throw new SocialRouteError("origin_invalid");
    const config = deps.config();
    if (!config) throw new SocialRouteError("not_found");
    const { clientId, botUsername } = config;
    const did = caller.did;
    const account = await deps.resolveAccount(did);
    if (!account) throw new SocialRouteError("account_required");
    const accountId = account.account_id;
    const store = deps.store(clientId);
    async function wallet(fresh: boolean) {
      const address = await deps.resolveWallet(did, fresh);
      if (!address || !await deps.member(accountId, address, did)) throw new SocialRouteError("blast_wallet_missing");
      return address;
    }
    return { clientId, botUsername, accountId, store, wallet };
  }

  return {
    GET: deps.kit.route({ ...spec, name: "GET /api/social/telegram", bucket: "social_me_read" }, async (ctx) => {
      const { clientId, botUsername, accountId, store, wallet } = await owner(ctx);
      const link = await store.byAccount(accountId);
      // The owner must still be able to disconnect if the wallet disappears or Privy is down.
      const address = link?.address ?? await wallet(false);
      return ctx.json({ linked: !!link, address, clientId, botUsername, grantId: link?.grantId ?? null });
    }),
    POST: deps.kit.route({ ...spec, name: "POST /api/social/telegram", bucket: "social_me_read" }, async (ctx) => {
      const { accountId, store, wallet } = await owner(ctx);
      const input = await readSocialJsonWithSchema(ctx.request, actionSchema, 16_384);
      if (input.action === "cancel") {
        if (!await store.cancelPending(accountId, input.challenge)) throw new SocialRouteError("invalid_request");
        return ctx.json({ ok: true });
      }
      if (input.action === "disconnect") {
        const link = await store.byAccount(accountId);
        if (link?.grantId !== input.grantId || !await store.revoke(link.grantId)) throw new SocialRouteError("invalid_request");
        return ctx.json({ ok: true });
      }
      await ctx.consume("social_account_update");
      if (input.action === "start") {
        const address = await wallet(false);
        if (input.address !== address) throw new SocialRouteError("invalid_request");
        const challenge = await store.start(accountId, address);
        return ctx.json({ challenge });
      }
      const confirmed = await store.confirm(accountId, await wallet(true), input.challenge, input.code);
      if (!confirmed) throw new SocialRouteError("invalid_request");
      return ctx.json({ ok: true });
    }),
  };
}
