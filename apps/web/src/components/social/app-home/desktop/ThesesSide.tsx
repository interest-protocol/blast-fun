"use client";

import { personName } from "@blast/core/lib/format.ts";
import { CoinFollow } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import { TradersToFollow } from "#web/components/blast-ui/blocks/home/desktop/TradersToFollow.tsx";
import { LEADERBOARD_PATH, profilePath } from "#web/components/blast-ui/nav.ts";
import { readableUsd } from "#web/lib/market-format.ts";

import { PostFollow } from "../../post/PostFollow.tsx";
import { useHidesOwn } from "../use-own-wallets.ts";
import { useWeekTraders } from "./use-week-traders.ts";

/** How many traders the list names. The whole ranking is a press away. */
const TRADERS_SHOWN = 8;

/** Beside the Theses feed on a wide screen: who made the most in seven days, to follow. `on`: it is on screen, so it reads. */
export function ThesesSide({ guest, on, signIn }: Readonly<{ guest: boolean; on: boolean; signIn: () => void }>) {
  const traders = useWeekTraders(on);
  const hides = useHidesOwn();
  // A server without the list, or a week nobody made money in: no card, never an empty one.
  if (traders?.length === 0) return null;
  return <TradersToFollow allHref={LEADERBOARD_PATH} rows={traders?.slice(0, TRADERS_SHOWN).map(({ actor, pnl_usd }) => ({
    key: actor.callsign, name: personName(actor), src: actor.avatar_url, href: profilePath(actor.callsign), profit: hides(actor.callsign) ? null : readableUsd(pnl_usd),
    follow: guest ? <CoinFollow callsign={actor.callsign} following={false} onToggle={signIn} /> : <PostFollow callsign={actor.callsign} persistent />,
  })) ?? null} />;
}
