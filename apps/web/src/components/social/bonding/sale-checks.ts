import { exactDecimal } from "@blast/core/lib/exact-amount.ts";
import { vestingDurationText } from "@blast/core/web/contracts/vesting.ts";
import type { SocialPresaleDetail, SocialPresaleTerms } from "@blast/core/web/contracts/presales.ts";
import { teamShares } from "@blast/core/modules/presale/presentation.ts";
import type { CoinStat } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { gainOver } from "#web/lib/market-format.ts";

import { checkShareText, largestShareText, poolStat } from "./coin-checks.ts";
import type { CheckStats } from "./coin-risk.ts";
import { isRounding } from "./curve-risk.ts";

type TokenRecipient = SocialPresaleTerms["supply"]["recipients"][number];

export type LaunchChange = Readonly<{ dir: "up" | "down" | "flat"; pct: string; bps: number }>;

/** The price the pool opens at against the price backers pay, both in the sale's own coin and fixed when it is created. In whole percents, cut; flat within a rounding of each other. */
export function launchChange(terms: SocialPresaleTerms | null): LaunchChange | null {
  const entry = exactDecimal(terms?.presale_price_quote);
  const launch = exactDecimal(terms?.launch_price_quote);
  const change = entry && launch && gainOver(launch, entry, "whole");
  if (!change) return null;
  const bps = (Number(terms?.launch_price_quote) / Number(terms?.presale_price_quote) - 1) * 10_000;
  return isRounding(bps) ? { dir: "flat", pct: "0%", bps: 0 } : { dir: change.dir, pct: change.pct, bps };
}

function launchStat(terms: SocialPresaleTerms): CoinStat | undefined {
  const change = launchChange(terms);
  if (!change) return undefined;
  if (change.dir === "flat") return { text: "Same price", value: 0, unbanded: true, say: "Trading starts at the price backers pay" };
  return { text: change.pct, value: change.bps, say: `Trading starts ${change.pct.slice(1)} ${change.dir === "down" ? "below" : "above"} the price backers pay` };
}

/** Whether the team can sell at launch. The schedule is linear and nobody can cancel it. A lock nobody read is unknown, never "unlocked". */
function lockText(recipients: readonly TokenRecipient[]): string {
  if (recipients.some(({ lock }) => lock === undefined)) return "lock unknown";
  const lengths = recipients.flatMap(({ lock }) => (lock ? [Number(lock.duration_ms)] : []));
  if (lengths.length === 0) return "unlocked";
  if (lengths.length < recipients.length) return "part unlocked";
  // Several schedules: the shortest, so the row never promises a longer wait than the first of them.
  return `vests ${vestingDurationText(Math.min(...lengths))}`;
}

/** The team's coins, judged as a curve's dev is. Locked coins count too: a schedule delays the selling, it does not take the coins away. */
function teamStat(terms: SocialPresaleTerms): CoinStat {
  const recipients = teamShares(terms);
  const value = recipients.reduce((total, { bps }) => total + bps, 0);
  if (value === 0) return { text: "None", value, say: "The team takes no coins" };
  const share = checkShareText(value);
  const lock = lockText(recipients);
  return { text: `${share} \u00b7 ${lock}`, value, say: `The team takes ${share} of the supply, ${lock}` };
}

/**
 * The most of the supply these commitments can become. Tokens are shared out by commitment, and the pool opens only
 * once the target is reached, so a sale still filling counts against its target: one early backer is not "100%".
 */
function supplyShareOf(commitments: bigint, sale: SocialPresaleDetail["presale"], participantsBps: number): number {
  const raised = BigInt(sale.raised_atoms);
  const target = BigInt(sale.target_atoms);
  const total = raised > target ? raised : target;
  return total === 0n ? 0 : Number((commitments * BigInt(participantsBps)) / total);
}

/** Whether the read leaves backers out: it counts some and lists none, or it is older than the screen, which already counts more (`counted`). */
export function missesBackers({ presale, backers }: SocialPresaleDetail, counted: number): boolean {
  return counted > presale.participants || (presale.participants > 0 && backers.top.length === 0);
}

const NO_BACKER: CoinStat = { text: "None yet", value: 0, unbanded: true, say: "Nobody has backed this sale yet" };

/** The largest backer and the ten largest. `backers.top` comes largest first. */
function backerStats({ presale, backers }: SocialPresaleDetail, participantsBps: number, missing: boolean): Pick<CheckStats, "largest" | "top10"> {
  const commitments = backers.top.slice(0, 10).map((backer) => BigInt(backer.commitment_atoms));
  const [first] = commitments;
  if (first === undefined) return missing ? {} : { largest: NO_BACKER, top10: NO_BACKER };
  const largest = supplyShareOf(first, presale, participantsBps);
  const top10 = supplyShareOf(commitments.reduce((total, one) => total + one, 0n), presale, participantsBps);
  const [largestText, top10Text] = [largest === 0 ? "<0.1%" : largestShareText(largest), top10 === 0 ? "<0.1%" : checkShareText(top10)];
  return {
    largest: { text: largestText, value: largest, say: `The largest backer gets at most ${largestText} of the supply` },
    top10: { text: top10Text, value: top10, say: `The ten largest backers get at most ${top10Text} of the supply` },
  };
}

/**
 * A sale's Risk before it launches, on the checks and bands of a coin's (`coin-risk.ts`): what it launches at, its
 * pool, the team's coins and the biggest backers. All but the backers are fixed when the sale is created. A figure
 * the read did not answer leaves its row out and keeps the level from ever saying Low (`unread`). `counted` is how
 * many backers the screen already shows, where that is fresher than this read.
 */
export function saleCheckStats(detail: SocialPresaleDetail, counted = 0): CheckStats {
  const { presale, terms } = detail;
  if (terms === null) return { sale: true, unread: true };
  const launch = launchStat(terms);
  // Both sides of the pool, as the coin page counts it once it trades.
  const liq = presale.target_usd === null ? undefined : poolStat(String((Number(presale.target_usd) * 2 * terms.raise.pool_bps) / 10_000));
  const missing = missesBackers(detail, counted);
  const unread = !launch || !liq || missing;
  return {
    sale: true,
    launch,
    liq,
    dev: teamStat(terms),
    ...backerStats(detail, terms.supply.participants.bps, missing),
    ...(unread && { unread: true as const }),
  };
}
