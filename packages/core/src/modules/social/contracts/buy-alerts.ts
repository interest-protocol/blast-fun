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
 * Two reads fill that in. This one is the viewer's own, answered before any
 * trade lands, so the people they follow are named without a read per trade.
 * Everybody else is named one *fill* at a time by
 * `GET /api/social/home/trade/{activity_id}/trader`
 * (`contracts/trader-profiles.ts`), keyed by the fill's own event cursor.
 *
 * Per fill, not per wallet: the same trader filling again is its own read, so
 * an answer belongs to the fill that asked for it and can never be pinned to a
 * different trade. The URL is identical in every tab, so the answer is shared
 * at the edge and coalesced per cursor at the origin -- one read serves every
 * tab that saw that fill, in that region, for the cache window. How close that
 * comes to a single read fleet-wide has not been measured against a live
 * board; the figure in the PR is from the pacing constants and the cache
 * header. Nothing per viewer runs on the server when a trade lands.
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
