import { z } from "zod";

import { feedItemDefinitions } from "./items.ts";
import { SOCIAL_FOLLOW_LIMIT } from "./follows.ts";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

/**
 * Who the live tape's trades are by.
 *
 * A trade on the tape carries the trader's wallet and nothing else, so the tape
 * has to say who that wallet is: every public Blast account shows its callsign
 * and face ("maya bought $120 of ORBIT") rather than a short wallet address,
 * and a wallet no account names keeps its address.
 *
 * Two reads fill that in, neither of them per trade. This one is the viewer's
 * own, answered before any trade lands. Everybody else is named one wallet at
 * a time by `GET /api/social/home/trader/{address}/{atMs}`
 * (`contracts/trader-profiles.ts`), whose URL is the same in every tab, so one
 * stranger's fill costs the origin a single read however many tabs are
 * watching. Nothing per viewer runs on the server when a trade lands.
 *
 * - `GET /api/social/me/following/wallets`: the wallets of the accounts the
 *   caller follows that the naming rule names now (public, sharing, wallet
 *   linked), and the person behind each one, so a tab can name a trade the
 *   moment it lands rather than reading anything per buy. Signed-in account
 *   required, bucket `social_read`, read on the primary (a follow just
 *   written counts), `private, no-store`. Schema
 *   `following-wallets-response`.
 */
export const SOCIAL_FOLLOWING_WALLETS_PATH = "/api/social/me/following/wallets";
export const SOCIAL_FOLLOWING_WALLETS_ROUTE = `GET ${SOCIAL_FOLLOWING_WALLETS_PATH}`;

export const socialFollowingWalletsSchema = z
  .strictObject({
    wallets: z
      .array(z.string().regex(SUI_OBJECT_ID_PATTERN))
      .max(SOCIAL_FOLLOW_LIMIT)
      .refine((wallets) => new Set(wallets).size === wallets.length)
      .meta({ uniqueItems: true }),
    people: z
      .array(
        z.strictObject({
          wallet: z.string().regex(SUI_OBJECT_ID_PATTERN),
          actor: feedItemDefinitions.accountActor,
        }),
      )
      .max(SOCIAL_FOLLOW_LIMIT)
      .meta({
        description:
          "The person behind each wallet in `wallets`, by the same naming rule: who a trade from it is by. One entry per wallet.",
      }),
  })
  .meta({
    title: "Following wallets",
    description:
      "GET /api/social/me/following/wallets 200: the wallets the naming rule names now for the accounts the caller follows, and the person behind each (private, never cached).",
  });

export type SocialFollowingWallets = z.infer<typeof socialFollowingWalletsSchema>;
