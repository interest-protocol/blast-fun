import { COINS, PRESALE, VIEWER } from "../stub/board.ts";
import { OPEN_SALE_ID, SCHEDULE_ID } from "../stub/page-reads.ts";

const ID = `0x${"7".repeat(64)}`;

/** One address for each page, by its folder without route groups. */
export const PAGES: Readonly<Record<string, string>> = {
  "": "/",
  "agent/sign": "/agent/sign",
  airdrop: "/airdrop",
  claims: "/claims",
  "coin/[coinKey]": `/coin/${encodeURIComponent(COINS.MOON!.coinType)}`,
  create: "/create",
  "crew/[callsign]": `/@${VIEWER.callsign}`,
  "crew/[callsign]/followers": `/@${VIEWER.callsign}/followers`,
  "crew/[callsign]/following": `/@${VIEWER.callsign}/following`,
  feed: "/feed",
  history: "/history",
  invites: "/invites",
  launch: "/launch",
  leaderboard: "/leaderboard",
  notifications: "/notifications",
  "off-the-board": "/off-the-board",
  "p/[postId]": "/p/a-1002-1-0-0",
  "presale/[presaleId]": `/presale/${OPEN_SALE_ID}`,
  "presale/[presaleId]/receipt/[wallet]": `/presale/${PRESALE.presaleId}/receipt/${VIEWER.address}`,
  "presale/allowlists/new": "/presale/allowlists/new",
  privacy: "/privacy",
  settings: "/settings",
  "sign-in": "/sign-in",
  terms: "/terms",
  vesting: "/vesting",
  "vesting/[scheduleId]": `/vesting/${SCHEDULE_ID}`,
  "vesting/new": "/vesting/new",
  "wallet/[address]": `/wallet/${ID}`,
};
