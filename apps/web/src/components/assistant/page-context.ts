import type { PageContext } from "@blast/core/modules/assistant/contract.ts";
import { parseCoinPageKey } from "@blast/core/modules/launchpad-coin/page-key.ts";

import { isHomePath, LAUNCH_PATH, LEADERBOARD_PATH, profileCallsignOf } from "#web/components/blast-ui/nav.ts";

function coinOf(segment: string): PageContext["coin"] {
  let key;
  try {
    key = parseCoinPageKey(decodeURIComponent(segment));
  } catch {
    return undefined;
  }
  return key ? { network: "sui:mainnet", id: key.kind === "launch-id" ? key.launchId : key.coinType } : undefined;
}

/** What the agent is told about the page: its kind, and the coin it shows. Never whose profile it is. */
export function pageContext(pathname: string): PageContext {
  const [, section, segment] = pathname.split("/");
  if (section === "coin" && segment) {
    const coin = coinOf(segment);
    return coin ? { page: "coin", coin } : { page: "coin" };
  }
  if (section === "presale") return { page: "presale" };
  if (isHomePath(pathname)) return { page: "home" };
  if (pathname === LAUNCH_PATH) return { page: "launch" };
  if (pathname === LEADERBOARD_PATH) return { page: "leaderboard" };
  return { page: profileCallsignOf(pathname) === null ? "other" : "profile" };
}
