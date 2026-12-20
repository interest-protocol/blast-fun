import { STAT_WORD, statLabel, TOP10_SERVICES_NOTE, type CoinStat, type CoinStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { CoinRiskFact, CoinRiskModel, RiskState } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import type { CurveRisk } from "./curve-risk.ts";
import type { CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";

/** Exclusive upper bounds in basis points, from the Coin checks board. */
const CHECK_BANDS: Readonly<Record<"top10" | "largest" | "dev" | "snipers", readonly [number, number]>> = {
  top10: [2_500, 4_000],
  // Jose, 2026-12-19: one holder above 10% of supply is High. Low under 5%, Medium from 5% to 10%.
  largest: [500, 1_001],
  dev: [500, 1_200],
  // The board's own bands for snipers (note n1): low under 3%, medium under 8%, high at or above.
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
export type CheckStats = CoinStats & Readonly<{
  curve?: CurveRisk;
  largest?: CoinStat;
  top25?: CoinStat;
  /**
   * Top 10 or Dev has not been read yet (the coin's row came without its trader stats, as a refresh
   * past the server's holder-health budget does). Either could be the High, so no level but High
   * shows over the rest: a card that said Low on Largest alone turned High a moment later.
   */
  unread?: true;
}>;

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

/**
 * What Top 10's shares are measured against. The curve and pool wallets are not holders, but their
 * coins stay in the supply, so on a coin still filling its curve every share reads low.
 */
export const SUPPLY_NOTE = "Shares are of the whole supply, coins still in the curve or pool included";

/** What a check's label opens: Top 10's supply rule, and what a share leaves out of the holders. */
export function checkNote(key: CheckKey, stat: CoinStat): string | undefined {
  if (key === "top10") return stat.excludesServices ? `${TOP10_SERVICES_NOTE}. ${SUPPLY_NOTE}` : SUPPLY_NOTE;
  if (!stat.excludesServices) return undefined;
  return key === "largest" ? LARGEST_SERVICES_NOTE : undefined;
}

const STATE_RANK: Readonly<Record<RiskState, number>> = { ok: 0, watch: 1, risk: 2, extreme: 3 };

/** Jose, 2026-12-19: a dev that sold under 30% of its buy is fine, 30–50% is Medium, over 50% High. */
function sellBand(percent: NonNullable<CoinStat["sellPercent"]>): RiskState {
  if (percent === ">50" || percent > 50) return "risk";
  return percent >= 30 ? "watch" : "ok";
}

function holdingBand(key: CheckKey, stat: CoinStat): RiskState | undefined {
  const band = key === "liq" ? undefined : CHECK_BANDS[key];
  if (!band) return undefined;
  return stat.value < band[0] ? "ok" : stat.value < band[1] ? "watch" : "risk";
}

/** A check's state; the Dev row's is the worse of what it holds and how much of its buy it sold. */
function bandOf(key: CheckKey, stat: CoinStat): RiskState | undefined {
  if (stat.none || stat.unbanded) return undefined;
  const held = holdingBand(key, stat);
  if (key !== "dev" || stat.sellPercent === undefined || !held) return held;
  const selling = sellBand(stat.sellPercent);
  return STATE_RANK[selling] > STATE_RANK[held] ? selling : held;
}

/** The part of the Dev row that set its state: the holding unless only the selling reaches it. */
function devReason(stat: CoinStat, state: RiskState): string {
  const [holding, selling] = stat.text.split(" \u00b7 ");
  const sellingSetIt = stat.sellPercent !== undefined && holdingBand("dev", stat) !== state;
  return sellingSetIt && selling ? `dev ${selling}` : `dev ${holding!.toLowerCase()}`;
}

export type CheckRow = Readonly<{ key: CheckKey; stat: CoinStat; state: RiskState | undefined }>;

export type CoinChecks = Readonly<{
  curve?: CurveRisk;
  rows: readonly CheckRow[];
  /** The worst state among the checks with a figure; absent when none has one. */
  worst?: RiskState;
  /** A check that decides the level is still unread (`CheckStats.unread`). */
  unread?: true;
}>;

/**
 * The checks and one level for all of them. The level is the worst state among the checks that
 * have a figure: with nothing measured there is no level at all, because "Low" over a coin nobody
 * has looked at is a lie told confidently.
 */
export function coinChecks(stats: CheckStats, bundle?: RiskState): CoinChecks | null {
  // A check with no figure is not shown: no dash, no "No dev wallet", no "No holder data yet".
  const rows = CHECK_KEYS.flatMap((key) => {
    const stat = stats[key];
    return stat && !stat.none ? [{ key, stat, state: bandOf(key, stat) }] : [];
  });
  // An answered Bundle keeps the card (and its New to Blast row) even when no share has a figure.
  if (rows.length === 0 && !bundle && !stats.curve) return null;
  // Bundle is read outside the stats and counts once it has a band.
  const states = [...rows.map((row) => row.state), bundle, stats.curve?.warning?.state];
  const worst = (["extreme", "risk", "watch", "ok"] as const).find((state) => states.includes(state));
  return { rows, worst, ...(stats.curve && { curve: stats.curve }), ...(stats.unread && { unread: true as const }) };
}

/** Bundle's band, or where its read stands (`linkedCheckState`). */
export type LinkedVerdictInput = RiskState | "loading" | "failed" | "none" | undefined;

/**
 * The level a screen may show, or null. An unread check could still be the risk, so no level over
 * it: while the linked read is in flight there is none, and a failed read shows one only when
 * another check is already High. The Checks card, the chip beside Buy and the share card all ask
 * this, so they never disagree.
 */
export function shownVerdict(checks: CoinChecks | null, linked: LinkedVerdictInput): RiskState | null {
  const worst = checks?.worst;
  if (worst === "extreme") return worst;
  if (checks?.curve?.incomplete && worst === "ok") return null;
  if (!worst || linked === "loading" || ((linked === "failed" || checks?.unread) && worst !== "risk")) return null;
  return worst;
}

/**
 * The level beside Buy. While the linked-wallets read has not answered, the bar says only High,
 * the one level an unread check cannot overturn, and otherwise waits, rather than show Low and turn
 * High a moment later.
 */
export function dockVerdict(checks: CoinChecks | null, linked: LinkedVerdictInput): RiskState | null {
  const waiting = linked === undefined || linked === "loading";
  const level = shownVerdict(checks, waiting ? undefined : linked);
  return waiting && level !== "extreme" && level !== "risk" ? null : level;
}

/** The checks with Bundle counted once it has a band, and the level a screen may show. */
export function judgedChecks(stats: CheckStats, linked: LinkedVerdictInput) {
  const checks = coinChecks(stats, linked === "ok" || linked === "watch" || linked === "risk" || linked === "extreme" ? linked : undefined);
  return { checks, level: shownVerdict(checks, linked) };
}

/** A check's value as the card writes it; nothing for an unmeasured one. */
function checkValue(stat: CoinStat): string | null {
  return stat.none ? null : stat.text;
}

/** Which check names the level when several share its band: the dev first, then one holder, then the ten. */
const REASON_ORDER: readonly CheckKey[] = ["dev", "largest", "top10", "snipers", "liq"];

/** The check a level names as its cause, as the start of a short phrase. */
const REASON_WORD: Readonly<Record<CheckKey, string>> = {
  top10: "top 10 hold", largest: "largest holder", dev: "dev", snipers: "snipers", liq: "liquidity",
};

/**
 * Why the level is what it is, with the figure that set it: "dev holds 34.8%", "largest holder
 * 11.0%", "bundle 6.2%". Of the checks at the level's band the dev names it first, then the
 * largest holder, Top 10 and snipers; Bundle names it only when no other check does. A Low level needs no reason. Null when nothing names it.
 */
export function levelReason(checks: CoinChecks | null, level: RiskState | null, bundle?: CoinRiskFact | null): string | null {
  if (!checks || !level || level === "ok") return null;
  const warning = checks.curve?.warning;
  if (warning?.state === level) return `${warning.label.toLowerCase()} ${warning.value}`;
  const row = REASON_ORDER.map((key) => checks.rows.find((item) => item.key === key && item.state === level)).find(Boolean);
  if (row) {
    // The dev row is "Holds 34.8% · sold 56% of buy": the reason names the part that set the band.
    if (row.key === "dev") return devReason(row.stat, level);
    // "Liq" has no band, so it never sets a level.
    return `${REASON_WORD[row.key]} ${row.stat.text}`;
  }
  return bundle?.state === level ? `bundle ${bundle.value.replace(/^Yes \u00b7 /, "")}` : null;
}

/** The checks that have a band, as short facts in the card's order; Liq has none, so it is not one. */
export function riskFacts(checks: CoinChecks | null): CoinRiskFact[] {
  return (checks?.rows ?? []).flatMap(({ key, stat, state }) => {
    const value = checkValue(stat);
    const note = checkNote(key, stat);
    return state && value ? [{ label: CHECK_WORD[key], value, state, ...(note && { note }) }] : [];
  });
}

/** Same hover and focus details in the panel and on the trade dock. */
export function verdictFacts(checks: CoinChecks | null, bundle?: CoinRiskFact | null): CoinRiskFact[] {
  return [...(checks?.curve?.facts ?? []), ...riskFacts(checks), ...(bundle ? [bundle] : [])];
}

/**
 * A fact as the share card's narrow cell writes it. The Dev row's "Holds 34.8% · hasn't sold" would
 * shrink to a third of its neighbours there, so the cell reads "Dev holds 34.8%", with "· sold"
 * only when the dev has sold (the percent stays on the coin page's row).
 */
function shareCardFact(fact: CoinRiskFact): CoinRiskFact {
  if (fact.label !== CHECK_WORD.dev || !fact.value.startsWith("Holds ")) return fact;
  const [held, selling] = fact.value.slice("Holds ".length).split(" \u00b7 ");
  // "sold 56% of buy" shrinks the cell's figure to half its neighbours'; the cell keeps "sold".
  return { ...fact, label: "Dev holds", value: selling?.startsWith("sold") ? `${held} \u00b7 sold` : held! };
}

/**
 * The risk card's facts, from the figures the page already shows: the level and its checks, then
 * holders, market cap, liquidity and burned supply. A figure the page does not have is left off, and
 * there is no card until the page itself has a level to show.
 */
export function coinRiskModel(input: Readonly<{
  share: CoinShareModel;
  checks: CoinChecks | null;
  level: RiskState | null;
  bundle: CoinRiskFact | null;
  holders: number | null;
  liquidity: string | null;
  burned: string | null;
}>): CoinRiskModel | null {
  const { share, checks, level } = input;
  if (!checks || !level) return null;
  const top10 = checks.rows.find((row) => row.key === "top10");
  const cells = riskFacts(checks).filter(fact => fact.label !== CHECK_WORD.top10).map(shareCardFact);
  if (input.bundle) cells.push(input.bundle);
  if (checks.curve?.warning?.state === level) {
    cells.sort((a, b) => STATE_RANK[b.state ?? "ok"] - STATE_RANK[a.state ?? "ok"]);
    cells.unshift(checks.curve.warning);
  }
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
    state: level,
    top10: top10 ? { bps: top10.stat.value, text: top10.stat.text, state: top10.state ?? "ok", ...(top10.stat.excludesServices && { excludesServices: true as const }) } : null,
    checks: cells.slice(0, 4),
    facts,
  };
}

/**
 * What the dock's verdict column shows. While the coin's figures or the linked-wallets read are on
 * their way it is "pending" (a skeleton holding the room); it collapses to null only when both have
 * settled with nothing to say, so Buy and Sell move at most once, and on most coins never.
 */
export function dockVerdictState(
  level: RiskState | null,
  figures: "loading" | "missing" | "ready",
  linked: LinkedVerdictInput,
): RiskState | "pending" | null {
  if (level) return level;
  return figures === "loading" || linked === undefined || linked === "loading" ? "pending" : null;
}
