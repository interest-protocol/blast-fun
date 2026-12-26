import { normalizeSuiAddress } from "@mysten/sui/utils";

import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { AIRDROP_SEND_PATH, airdropSendRequest } from "@blast/core/modules/social/contracts/airdrops.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { blastWalletOf } from "@blast/server/modules/social/coins/runtime.ts";
import { readSocialJsonWithSchema, type SocialRequestContext } from "@blast/server/modules/social/route-kit/route.ts";
import { sharedSocialRouteKit } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { findPresaleTransaction } from "@blast/server/modules/sponsor/runtime.ts";

import { claimAirdropSend, settleEarlierSends } from "./sends.ts";

/** Asked by the airdrop page before the wallet signs, and again right before each batch goes out. */
export async function send(
  context: SocialRequestContext,
  { walletOf, find }: Readonly<{ walletOf: typeof blastWalletOf; find: typeof findPresaleTransaction }> = { walletOf: blastWalletOf, find: findPresaleTransaction },
): Promise<Response> {
  if (!context.caller) throw new SocialRouteError("unauthorized");
  const ask = await readSocialJsonWithSchema(context.request, airdropSendRequest);
  // Only a wallet's own account may hold its airdrops back.
  const wallet = await walletOf(context.caller);
  if (wallet === null || normalizeSuiAddress(wallet) !== ask.sender) throw new SocialRouteError("invalid_request");
  await settleEarlierSends(context, ask, find);
  return context.json(await claimAirdropSend(context, ask, Date.now()));
}

export function airdropRoutes() {
  return processSingleton("social.airdrop-routes", () => ({
    send: sharedSocialRouteKit().route({ name: `POST ${AIRDROP_SEND_PATH}`, auth: "account", bucket: "social_airdrop", cache: "private" }, (context) => send(context)),
  }));
}
