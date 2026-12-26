import { STAT_WORD, statLabel, TOP10_SERVICES_NOTE, type CoinStat, type CoinStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { FEW_HOLDERS, HIGH_HOLDER_BPS, RISK_RANK, worstFirst, type CoinRiskFact, type CoinRiskModel, type RiskState } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import { PRICE_CHANGE, type CurveRisk } from "./curve-risk.ts";
import type { CoinShareModel } from "#web/components/blast-ui/blocks/coin/coin-share-card.ts";

/** Exclusive upper bounds in basis points, from the Coin checks board. */
const CHECK_BANDS: Readonly<Record<"top10" | "largest" | "dev" | "launcher" | "snipers", readonly [number, number]>> = {
  top10: [2_500, 4_000],
  // Jose, 2026-12-19: one holder above 10% of supply is High. Low under 5%, Medium from 5% to 10%.
  largest: [500, HIGH_HOLDER_BPS],
  dev: [500, 1_200],
  // The dev's: handing the creator fees to another wallet never makes the launcher's own coins safer.
  launcher: [500, 1_200],
  // The board's own bands for snipers (note n1): low under 3%, medium under 8%, high at or above.
  // Tighter than the creator's because a sniper has already shown what it does with the coin.
  snipers: [300, 800],
};

/** Ours, in dollars: selling $100 into a $1,000 pool drops the price about 30%, into a $5,000 pool about 8%. */
export const THIN_POOL_USD = { high: 1_000, medium: 5_000 } as const;

/**
 * The checks the board names, in its order, less the ones no read answers. Holders and Trades are
 * there only as warnings (`CheckStats`): a coin with many holders or trades is not safe for that.
 *
 * Only measured risk checks contribute to the verdict. The New to Blast
 * buyer share is descriptive and has its own coverage and UTC boundary.
 * Mint authority stays with supply in Tokenomics.
 */
const CHECK_KEYS = ["launch", "top10", "holders", "trades", "largest", "dev", "launcher", "snipers", "liq"] as const;
type CheckKey = (typeof CHECK_KEYS)[number];

/**
 * Home's stats plus what only the coin page draws: the largest single holder's share, a check of its own, and the Top
 * 25 share, which sits under Top 10 and never moves the verdict: the board has no band for it.
 */
export type CheckStats = CoinStats & Readonly<{
  curve?: CurveRisk;
  largest?: CoinStat;
  /** The wallet that launched the coin, once another wallet owns the creator fees. Absent while `dev` is that wallet. */
  launcher?: CoinStat;
  /** Fewer than `FEW_HOLDERS` hold the coin. Absent with more, and while the count is unknown. */
  holders?: CoinStat;
  /** Nobody traded the coin for a day. Absent when somebody did, and while that is unknown. */
  trades?: CoinStat;
  top25?: CoinStat;
  /** Where a sale's pool opens beside what its backers pay. Only a sale that has not launched has it. */
  launch?: CoinStat;
  /** The figures are a sale's before its launch, so the rows say it in a sale's words (`SALE_WORD`). */
  sale?: true;
  /**
   * Top 10 or Dev has not been read yet (the coin's row came without its trader stats, as a refresh
   * past the server's holder-health budget does). Either could be the High, so no level but High
   * shows over the rest: a card that said Low on Largest alone turned High a moment later.
   */
  unread?: true;
  /** The dev sold an amount this screen has no read of. It could be the High, so the rest never add up to Low. */
  saleUnmeasured?: true;
}>;

/** Each check's label: Home's word, and the one the coin page adds. */
export const CHECK_WORD: Readonly<Record<CheckKey, string>> = { ...STAT_WORD, holders: "Holders", trades: "24h trades", largest: "Largest holder", launcher: "Launcher", launch: "Trading starts" };

/** What the shared checks are about before a sale launches: who gets the coins, not who holds them. */
const SALE_WORD: Readonly<Partial<Record<CheckKey, Readonly<{ label: string; reason: string; note: string }>>>> = {
  dev: { label: "Team", reason: "team", note: "Coins the creator set aside for chosen wallets when the sale was made" },
  largest: { label: "Top backer", reason: "top backer", note: "The most of the whole supply the largest backer can get" },
  top10: { label: "Top 10 backers", reason: "top 10", note: "The most of the whole supply the ten largest backers can get" },
  liq: { label: "Pool at launch", reason: "pool", note: "Both sides of the pool, in dollars, once the sale reaches its target" },
};

/** Largest when it leaves out service wallets, as Top 10 does when the read says so. */
export const LARGEST_SERVICES_WORD = "Largest excl. services";
export const LARGEST_SERVICES_NOTE = "Largest holder’s share, leaving out Blast, burn, router, exchange, bridge, gas station and payout wallets";

/** A check's label in a row with room: Top 10 and Largest state what they leave out. */
export function checkLabel(key: CheckKey, stat: CoinStat, sale?: true): string {
  const word = sale && SALE_WORD[key];
  if (word) return word.label;
  if (key === "top10") return statLabel(key, stat);
  return key === "largest" && stat.excludesServices ? LARGEST_SERVICES_WORD : CHECK_WORD[key];
}

/**
 * What Top 10's shares are measured against. The curve and pool wallets are not holders, but their
 * coins stay in the supply, so on a coin still filling its curve every share reads low.
 */
export const SUPPLY_NOTE = "Shares are of the whole supply, coins still in the curve or pool included";

/** Why a warning is one, for the checks that are only ever warnings. */
const WARNING_NOTE = {
  holders: `Fewer than ${FEW_HOLDERS} wallets hold this coin, so a low Top 10 or Bundle says little`,
  trades: "No trades in the last 24 hours, so there may be nobody to sell to",
  launch: "The price the pool opens at, against the price backers pay. Below it, backers start at a loss",
} as const;

/** Which wallet each row is, since a coin can have both. */
const WALLET_NOTE = {
  dev: "The wallet that owns this coin\u2019s creator fees now",
  launcher: "The wallet that launched this coin. It no longer owns the creator fees",
} as const;

/** What a check's label opens: Top 10's supply rule, what a share leaves out of the holders, whose wallet a row is, and why a warning is one. */
export function checkNote(key: CheckKey, stat: CoinStat, sale?: true): string | undefined {
  const word = sale && SALE_WORD[key];
  if (word) return word.note;
  if (key === "dev" || key === "launcher") return WALLET_NOTE[key];
  if (key === "holders" || key === "trades" || key === "launch") return WARNING_NOTE[key];
  if (key === "top10") return stat.excludesServices ? `${TOP10_SERVICES_NOTE}. ${SUPPLY_NOTE}` : SUPPLY_NOTE;
  if (!stat.excludesServices) return undefined;
  return key === "largest" ? LARGEST_SERVICES_NOTE : undefined;
}

/** Jose, 2026-12-19: a dev that sold under 30% of its buy is fine, 30–50% is Medium, over 50% High. */
function sellBand(percent: NonNullable<CoinStat["sellPercent"]>): RiskState {
  if (percent === ">50" || percent > 50) return "risk";
  return percent >= 30 ? "watch" : "ok";
}

/** Backers who pay more than the coin opens at start at a loss. Opening above what they paid proves nothing, so it has no band. */
function launchBand(bps: number): RiskState | undefined {
  return bps < 0 ? "watch" : undefined;
}

/** A thin pool is a warning; a deep one proves nothing, so it has no band. */
function poolBand(usd: number): RiskState | undefined {
  if (usd < THIN_POOL_USD.high) return "risk";
  return usd < THIN_POOL_USD.medium ? "watch" : undefined;
}

export type ShareKey = keyof typeof CHECK_BANDS;

function holdingBand(key: ShareKey, stat: CoinStat): RiskState {
  const band = CHECK_BANDS[key];
  return stat.value < band[0] ? "ok" : stat.value < band[1] ? "watch" : "risk";
}

/**
 * The Dev or Launcher row's state: the worse of what it holds and how much of its buy it sold. A wallet that sold
 * an amount nobody measured is not cleared by holding little: that is what is left after the sale.
 */
function walletBand(key: "dev" | "launcher", stat: CoinStat): RiskState | undefined {
  const held = holdingBand(key, stat);
  if (stat.sellPercent === undefined) return stat.sold && held === "ok" ? undefined : held;
  const selling = sellBand(stat.sellPercent);
  return RISK_RANK[selling] > RISK_RANK[held] ? selling : held;
}

function shareBand(key: ShareKey, stat: CoinStat): RiskState | undefined {
  return key === "dev" || key === "launcher" ? walletBand(key, stat) : holdingBand(key, stat);
}

/**
 * Of two readings of one share, the one that warns more. A sale nobody measured hides Low, so it warns more
 * than Low does, unless the first reading measured that sale.
 */
export function worseShare(key: ShareKey, first: CoinStat, second: CoinStat): CoinStat {
  if (first.sold && first.sellPercent !== undefined && second.sold && shareBand(key, second) === undefined) return first;
  const rank = (stat: CoinStat): number => {
    const state = stat.unbanded ? undefined : shareBand(key, stat);
    return state ? RISK_RANK[state] : 0.5;
  };
  const lead = rank(second) - rank(first) || second.value - first.value;
  return lead > 0 ? second : first;
}

/**
 * A check's state. Few holders, or a day with no trades, is Medium. Both at once is High: nobody holds
 * it and nobody trades it. With few holders no share is ever Low, except on a coin's first day, when
 * few holders is no warning (`fewHoldersStat`).
 */
function bandOf(key: CheckKey, stat: CoinStat, stats: CheckStats): RiskState | undefined {
  if (stat.none || stat.unbanded) return undefined;
  if (key === "liq") return poolBand(stat.value);
  if (key === "launch") return launchBand(stat.value);
  if (key === "holders") return stats.trades ? "risk" : "watch";
  if (key === "trades") return stats.holders ? "risk" : "watch";
  const band = shareBand(key, stat);
  return band === "ok" && stats.holders && !stats.holders.unbanded ? undefined : band;
}

/** The part of the Dev or Launcher row that set its state: the holding unless only the selling reaches it. */
function walletReason(key: "dev" | "launcher", word: string, stat: CoinStat, state: RiskState): string {
  const [holding, selling] = stat.text.split(" \u00b7 ");
  const sellingSetIt = stat.sellPercent !== undefined && holdingBand(key, stat) !== state;
  return `${word} ${sellingSetIt && selling ? selling : holding!.toLowerCase()}`;
}

/**
 * On its first day a coin may have no holder to judge, so its launch terms alone can say Low: a coin
 * launched on the form's defaults is never born a warning (Jose, 2026-12-23).
 */
function cleanLaunch({ curve, holders }: CheckStats): RiskState | undefined {
  return holders?.unbanded && curve && !curve.incomplete && !curve.warning ? "ok" : undefined;
}

/** The wallet sold, and nobody could say how much of its buy. */
export function soldUnmeasured(stat: CoinStat | undefined): boolean {
  return stat?.sold === true && stat.sellPercent === undefined;
}

export type CheckRow = Readonly<{ key: CheckKey; stat: CoinStat; state: RiskState | undefined }>;

export type CoinChecks = Readonly<{
  curve?: CurveRisk;
  rows: readonly CheckRow[];
  /** The worst state among the checks with a figure; absent when none has one. */
  worst?: RiskState;
  /** A check that decides the level is still unread (`CheckStats.unread`). */
  unread?: true;
  /** `CheckStats.saleUnmeasured`. */
  saleUnmeasured?: true;
  /** `CheckStats.sale`. */
  sale?: true;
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
    return stat && !stat.none ? [{ key, stat, state: bandOf(key, stat, stats) }] : [];
  });
  // An answered Bundle keeps the card (and its New to Blast row) even when no share has a figure.
  if (rows.length === 0 && !bundle && !stats.curve) return null;
  // Few holders is no warning on the first day, so nothing else would hold back a Low over a dev that may have sold it all.
  const saleUnmeasured = stats.saleUnmeasured || (stats.holders?.unbanded && [stats.dev, stats.launcher].some(soldUnmeasured));
  // Bundle is read outside the stats and counts once it has a band.
  const states = [...rows.map((row) => row.state), bundle, stats.curve?.warning?.state, cleanLaunch(stats)];
  const worst = (["extreme", "risk", "watch", "ok"] as const).find((state) => states.includes(state));
  return { rows, worst, ...(stats.curve && { curve: stats.curve }), ...(stats.unread && { unread: true as const }), ...(saleUnmeasured && { saleUnmeasured: true as const }), ...(stats.sale && { sale: true as const }) };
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
  if ((checks?.curve?.incomplete || checks?.saleUnmeasured) && worst === "ok") return null;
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

/**
 * Which check names the level when several share its band: a sale that opens below what its backers pay,
 * then the dev and the launcher, then one holder, then the ten.
 */
const REASON_ORDER: readonly CheckKey[] = ["launch", "dev", "launcher", "largest", "top10", "snipers", "holders", "trades", "liq"];

/** The check a level names as its cause, as the start of a short phrase. */
const REASON_WORD: Readonly<Record<CheckKey, string>> = {
  top10: "top 10 hold", largest: "largest holder", dev: "dev", launcher: "launcher", snipers: "snipers",
  holders: "holders", trades: "24h trades", liq: "liquidity", launch: "starts",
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
    // The row is "Holds 34.8% · sold 56% of buy": the reason names the part that set the band.
    const word = (checks.sale && SALE_WORD[row.key]?.reason) ?? REASON_WORD[row.key];
    if (row.key === "dev" || row.key === "launcher") return walletReason(row.key, word, row.stat, level);
    return `${word} ${row.stat.text}`;
  }
  return bundle?.state === level ? `bundle ${bundle.value.replace(/^Yes \u00b7 /, "")}` : null;
}

/** The checks that have a band, and a new coin's few holders, as short facts in the card's order. */
export function riskFacts(checks: CoinChecks | null): CoinRiskFact[] {
  return (checks?.rows ?? []).flatMap(({ key, stat, state }) => {
    const value = checkValue(stat);
    const note = checkNote(key, stat);
    return value && (state || key === "holders") ? [{ label: CHECK_WORD[key], value, ...(state && { state }), ...(note && { note }) }] : [];
  });
}

/** Same hover and focus details in the panel and on the trade dock. */
export function verdictFacts(checks: CoinChecks | null, bundle?: CoinRiskFact | null): CoinRiskFact[] {
  return [...(checks?.curve?.facts ?? []), ...riskFacts(checks), ...(bundle ? [bundle] : [])];
}

/**
 * A fact as the share card's narrow cell writes it. The Dev or Launcher row's "Holds 34.8% · hasn't sold" would
 * shrink to a third of its neighbours there, so the cell reads "Dev holds 34.8%", with "· sold"
 * only when the dev has sold (the percent stays on the coin page's row).
 */
function shareCardFact(fact: CoinRiskFact): CoinRiskFact {
  // The full label runs into its neighbour's there.
  if (fact.label === PRICE_CHANGE) return { ...fact, label: "At graduation" };
  const wallet = fact.label === CHECK_WORD.dev || fact.label === CHECK_WORD.launcher;
  if (!wallet || !fact.value.startsWith("Holds ")) return fact;
  const [held, selling] = fact.value.slice("Holds ".length).split(" \u00b7 ");
  // "sold 56% of buy" shrinks the cell's figure to half its neighbours'; the cell keeps "sold".
  return { ...fact, label: `${fact.label} holds`, value: selling?.startsWith("sold") ? `${held} \u00b7 sold` : held! };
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
  const rowOf = (key: CheckKey) => checks.rows.find((row) => row.key === key);
  const top10 = rowOf("top10");
  // Top 10 is the headline, and Holders and Liquidity are facts beside it: none is said twice.
  const beside: readonly string[] = [CHECK_WORD.top10, CHECK_WORD.holders, CHECK_WORD.liq];
  const cells = riskFacts(checks).filter(fact => !beside.includes(fact.label)).map(shareCardFact);
  if (input.bundle) cells.push(input.bundle);
  // Only four fit, so the ones that set the level come first.
  cells.sort(worstFirst);
  if (checks.curve?.warning?.state === level) cells.unshift(shareCardFact(checks.curve.warning));
  const facts = [
    input.holders === null ? null : { label: "Holders", value: input.holders.toLocaleString("en-US"), state: rowOf("holders")?.state },
    share.cap || share.capPending ? { label: "Market cap", value: (share.capLate ? null : share.cap) ?? "—" } : null,
    input.liquidity ? { label: "Liquidity", value: input.liquidity, state: rowOf("liq")?.state } : null,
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
    top10: top10 ? { bps: top10.stat.value, text: top10.stat.text, state: top10.state, ...(top10.stat.excludesServices && { excludesServices: true as const }) } : null,
    checks: cells.slice(0, 4),
    facts,
  };
}

/**
 * What the dock's verdict column shows. Until the coin's figures and the linked-wallets read have answered it is
 * "pending" (a skeleton). Then it always says something, as Home's preview does (`PreviewRisk`): the level, "checking"
 * while Top 10 or Dev is read again, or "unrated" when the checks settle without a level.
 */
export function dockVerdictState(
  level: RiskState | null,
  figures: "loading" | "unread" | "settled",
  linked: LinkedVerdictInput,
): RiskState | "pending" | "checking" | "unrated" {
  if (level) return level;
  if (figures === "loading" || linked === undefined || linked === "loading") return "pending";
  return figures === "unread" ? "checking" : "unrated";
}
