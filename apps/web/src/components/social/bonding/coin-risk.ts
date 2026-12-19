import { STAT_WORD, statLabel, TOP10_SERVICES_NOTE, type CoinStat, type CoinStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { CoinRiskModel, RiskState } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import type { CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";
import { LINKED_BANDS } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";

/** Exclusive upper bounds in basis points, from the Coin checks board. */
const CHECK_BANDS: Readonly<Record<"top10" | "largest" | "dev" | "snipers", readonly [number, number]>> = {
  top10: [2_500, 4_000],
  // One holder is the smallest possible group, so it takes the possibly-linked row's bands:
  // clean under 5%, watch under 15%, risky at or above.
  largest: [Number(LINKED_BANDS[0]), Number(LINKED_BANDS[1])],
  dev: [500, 1_200],
  // The board's own bands for snipers (note n1): clean under 3%, watch under 8%, risky at or above.
  // Tighter than the creator's because a sniper has already shown what it does with the coin.
  snipers: [300, 800],
};

/**
 * The checks the board names, in its order, less the ones no read answers.
 *
 * Only measured risk checks contribute to the verdict. The New to Blast
 * buyer share is descriptive and has its own coverage and UTC boundary.
 * Mint authority stays with supply in Tokenomics.
 */
const CHECK_KEYS = ["top10", "largest", "dev", "snipers", "liq"] as const;
type CheckKey = (typeof CHECK_KEYS)[number];

/**
 * Home's stats plus what only the coin page draws: the largest single holder's share, a check of its own, and the Top
 * 25 share, which sits under Top 10 and never moves the verdict: the board has no band for it.
 */
export type CheckStats = CoinStats & Readonly<{ largest?: CoinStat; top25?: CoinStat }>;

/** Each check's label: Home's word, and the one the coin page adds. */
export const CHECK_WORD: Readonly<Record<CheckKey, string>> = { ...STAT_WORD, largest: "Largest holder" };

/** Largest when it leaves out service wallets, as Top 10 does when the read says so. */
export const LARGEST_SERVICES_WORD = "Largest excl. service wallets";
export const LARGEST_SERVICES_NOTE = "Largest holder’s share, leaving out Blast, burn, router, exchange, bridge, gas station and payout wallets";

/** A check's label in a row with room: Top 10 and Largest state what they leave out. */
export function checkLabel(key: CheckKey, stat: CoinStat): string {
  if (key !== "largest") return statLabel(key, stat);
  return stat.excludesServices ? LARGEST_SERVICES_WORD : CHECK_WORD.largest;
}

/** What a check's label opens when it leaves service wallets out; nothing otherwise. */
export function checkNote(key: CheckKey, stat: CoinStat): string | undefined {
  if (!stat.excludesServices) return undefined;
  return key === "largest" ? LARGEST_SERVICES_NOTE : TOP10_SERVICES_NOTE;
}

export const VERDICT: Readonly<Record<RiskState, string>> = { ok: "Clean", watch: "Mixed", risk: "Risky" };

/** "top 10", "top 10 and dev", "top 10, dev and liq": the checks a verdict is drawn from, named. */
function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "nothing";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function bandOf(key: CheckKey, stat: CoinStat): RiskState | undefined {
  if (stat.none) return undefined;
  if (key === "dev" && stat.sold) return "risk";
  const band = key === "liq" ? undefined : CHECK_BANDS[key];
  if (!band) return undefined;
  return stat.value < band[0] ? "ok" : stat.value < band[1] ? "watch" : "risk";
}

export type CheckRow = Readonly<{ key: CheckKey; stat: CoinStat; state: RiskState | undefined }>;

export type CoinChecks = Readonly<{
  rows: readonly CheckRow[];
  /** The worst state among the checks with a figure; absent when none has one. */
  worst?: RiskState;
  /** "Clean on top 10 and dev": the verdict with the checks it is drawn from. */
  spoken: string;
}>;

/**
 * The checks and one word for all of them. The verdict is the worst state among the checks that
 * have a figure: with nothing measured there is no word at all, because "Clean" over a coin nobody
 * has looked at is a lie told confidently.
 */
export function coinChecks(stats: CheckStats, extra: readonly Readonly<{ name: string; state: RiskState }>[] = []): CoinChecks | null {
  const rows = CHECK_KEYS.flatMap((key) => {
    const stat = stats[key];
    return stat ? [{ key, stat, state: bandOf(key, stat) }] : [];
  });
  if (rows.length === 0) return null;
  // Checks drawn outside the stats (possibly linked wallets) count once they have a band.
  const judged = [
    ...rows.flatMap((row) => (row.state === undefined ? [] : [{ name: CHECK_WORD[row.key].toLowerCase(), state: row.state }])),
    ...extra,
  ];
  const states = judged.map((row) => row.state);
  const worst: RiskState | undefined = states.includes("risk") ? "risk" : states.includes("watch") ? "watch" : states[0] ? "ok" : undefined;
  return { rows, worst, spoken: worst ? `${VERDICT[worst]} on ${listed(judged.map((row) => row.name))}` : "" };
}

/** The possibly-linked row's band, or where its read stands (`linkedCheckState`). */
export type LinkedVerdictInput = RiskState | "loading" | "failed" | undefined;

/**
 * The verdict a screen may show, or null. An unread check could still be the risk, so no word over
 * it: while the linked read is in flight there is none, and a failed read shows one only when
 * another check already says Risky. The Checks card and the word beside Buy both ask this, so the
 * two never disagree.
 */
export function shownVerdict(checks: CoinChecks | null, linked: LinkedVerdictInput): Readonly<{ state: RiskState; word: string; spoken: string }> | null {
  const worst = checks?.worst;
  if (!checks || !worst || linked === "loading" || (linked === "failed" && worst !== "risk")) return null;
  return { state: worst, word: VERDICT[worst], spoken: `${checks.spoken}${linked === "failed" ? "; possibly linked wallets unavailable" : ""}` };
}

/** Each check's name at the width of the dock's chip, under the verdict word. */
const CAUSE_WORD: Readonly<Record<CheckKey, string>> = { top10: "Top 10", largest: "Largest", dev: "Dev", snipers: "Snipers", liq: "Liq" };

export type DockVerdict = Readonly<{ state: RiskState; word: string; spoken: string; cause: string | null }>;

/**
 * The verdict beside Buy. While the linked-wallets read has not answered, the bar says only Risky,
 * the one word an unread check cannot overturn, and otherwise waits, rather than show Clean and turn
 * Risky a moment later.
 */
export function dockVerdict(checks: CoinChecks | null, linked: LinkedVerdictInput): DockVerdict | null {
  const waiting = linked === undefined || linked === "loading";
  const verdict = shownVerdict(checks, waiting ? undefined : linked);
  if (!checks || !verdict || (waiting && verdict.state !== "risk")) return null;
  if (verdict.state === "ok") return { ...verdict, cause: null };
  // What made it Mixed or Risky: the checks at that state, the first named and the rest counted.
  const causes = [
    ...checks.rows.filter((row) => row.state === verdict.state).map((row) => CAUSE_WORD[row.key]),
    ...(linked === verdict.state ? ["Linked"] : []),
  ];
  const [first, ...rest] = causes;
  return { ...verdict, cause: first === undefined ? null : rest.length ? `${first} +${rest.length}` : first };
}

/** The checks with the possibly-linked row counted once it has a band, and the verdict a screen may show. */
export function judgedChecks(stats: CheckStats, linked: LinkedVerdictInput) {
  const banded = linked === "ok" || linked === "watch" || linked === "risk" ? [{ name: "possibly linked wallets", state: linked }] : [];
  const checks = coinChecks(stats, banded);
  return { checks, verdict: shownVerdict(checks, linked) };
}

/** A check's value as the card writes it: "Sold" for a dev who sold, nothing for an unmeasured one. */
function checkValue(stat: CoinStat): string | null {
  if (stat.sold) return "Sold";
  return stat.none ? null : stat.text;
}

/**
 * The risk card's facts, from the figures the page already shows: the checks and their verdict, then
 * holders, market cap, liquidity and burned supply. A figure the page does not have is left off.
 */
export function coinRiskModel(input: Readonly<{
  share: CoinShareModel;
  checks: CoinChecks | null;
  holders: number | null;
  liquidity: string | null;
  burned: string | null;
}>): CoinRiskModel | null {
  const { share, checks } = input;
  if (!checks?.worst) return null;
  const top10 = checks.rows.find((row) => row.key === "top10");
  const others = checks.rows.filter((row) => row.key !== "top10" && row.key !== "liq" && row.state !== undefined)
    .flatMap((row) => {
      const value = checkValue(row.stat);
      return value ? [{ label: CHECK_WORD[row.key], value, state: row.state }] : [];
    });
  const facts = [
    input.holders === null ? null : { label: "Holders", value: input.holders.toLocaleString("en-US") },
    share.cap ? { label: "Market cap", value: share.cap } : null,
    input.liquidity ? { label: "Liquidity", value: input.liquidity } : null,
    input.burned ? { label: "Burned", value: input.burned } : null,
  ].filter((fact) => fact !== null);
  return {
    coinType: share.coinType,
    iconUrl: share.iconUrl,
    symbol: share.symbol,
    name: share.name,
    quote: share.quote,
    url: share.url,
    curveIncluded: share.stage === "bonding" || share.stage === "graduating",
    verdict: { word: VERDICT[checks.worst], state: checks.worst, spoken: checks.spoken },
    top10: top10 && !top10.stat.none ? { bps: top10.stat.value, text: top10.stat.text, state: top10.state ?? "ok", ...(top10.stat.excludesServices && { excludesServices: true as const }) } : null,
    checks: others,
    facts,
  };
}

/**
 * What the dock's verdict column shows. While the coin's figures or the linked-wallets read are on
 * their way it is "pending" (a skeleton holding the room); it collapses to null only when both have
 * settled with nothing to say, so Buy and Sell move at most once, and on most coins never.
 */
export function dockVerdictState(
  verdict: DockVerdict | null,
  figures: "loading" | "missing" | "ready",
  linked: LinkedVerdictInput,
): DockVerdict | "pending" | null {
  if (verdict) return verdict;
  return figures === "loading" || linked === undefined || linked === "loading" ? "pending" : null;
}
