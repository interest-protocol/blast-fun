import { ago, personName, quoteOf, readsInCoin, servedUsd, shortAddress, shortDollars } from "@blast/core/web/format.ts";
import { vestingDurationText } from "@blast/core/web/contracts/vesting.ts";
import { saleShort } from "@blast/core/modules/presale/presentation.ts";
import type { SocialPresaleBacker, SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";
import { RISK_WORD } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import type { SaleBackerLine, SaleFacts, SaleFigure } from "#web/components/blast-ui/blocks/home/desktop/PresaleDetails.tsx";
import { followedBackerRows } from "#web/components/presale-pages/followed-backers.ts";
import { raisedAt } from "#web/components/presale-pages/raise-geometry.ts";
import { judgedChecks, levelReason, type CoinChecks } from "../../bonding/coin-risk.ts";
import { saleCheckStats } from "../../bonding/sale-checks.ts";

/** The level of a sale or a coin nothing could be read of. */
const UNRATED = "Unrated";

/** A preview whose read did not answer: every figure is unknown, and nothing says "Low". */
export const UNREAD_SALE: SaleFacts = {
  line: null, openToAll: false, price: null, pool: null, team: null, top10: null, yours: null, backers: [], level: UNRATED, reason: null,
};

const LINE_POINTS = 32;

/** The raise at even steps from the opening to now, from nothing: the read's points sit at the commits' own times. */
function raiseLine({ presale, raise }: SocialPresaleDetail, nowMs: number): number[] | null {
  const start = presale.opened_ms ?? presale.start_ms;
  const end = Math.min(nowMs, presale.end_ms);
  if (raise.points.length === 0 || end <= start) return null;
  const line = Array.from({ length: LINE_POINTS }, (_, index) => raisedAt(raise.points, start + ((end - start) * index) / (LINE_POINTS - 1), presale));
  return [0, ...line];
}

function figureOf(checks: CoinChecks | null, key: CoinChecks["rows"][number]["key"]): SaleFigure | null {
  const row = checks?.rows.find((item) => item.key === key);
  if (!row) return null;
  const warned = row.state && row.state !== "ok";
  return { text: row.stat.text, ...(warned && { warning: RISK_WORD[row.state] }) };
}

/** A commitment as the row writes the raise beside it: "$1.2K", or "1.2K SUI" for a sale raising in a coin. */
function commitmentText({ commitment_usd: usd, commitment_atoms: atoms }: SocialPresaleBacker, sale: SocialPresaleDetail["presale"]): string {
  if (readsInCoin(quoteOf(sale)) || usd === null) return saleShort(sale, usd, atoms);
  return shortDollars(servedUsd(usd, atoms));
}

/** The people the viewer follows first, then everyone else, each by their last commit. */
function backerLines({ presale, backers }: SocialPresaleDetail, entry: SocialPresaleViewerEntry | null, nowMs: number): SaleBackerLine[] {
  const followed = followedBackerRows(presale, entry);
  const people = new Set(followed.map((backer) => backer.account?.callsign));
  const others = backers.top.filter((backer) => !backer.account || !people.has(backer.account.callsign));
  const line = (follows: boolean) => (backer: SocialPresaleBacker): SaleBackerLine => ({
    key: backer.wallet,
    name: backer.account ? personName(backer.account, "@") : shortAddress(backer.wallet),
    avatar: backer.account?.avatar_url ?? null,
    followed: follows,
    amount: commitmentText(backer, presale),
    when: backer.last_commit_ms === null ? "" : ago(backer.last_commit_ms, nowMs),
  });
  const newest = (rows: typeof others) => rows.toSorted((a, b) => (b.last_commit_ms ?? 0) - (a.last_commit_ms ?? 0));
  return [...newest(followed).map(line(true)), ...newest(others).map(line(false))].slice(0, 3);
}

/** How long a backer's own coins take to unlock. Coins paid at once need no line, so a lock nobody read says that it is unknown. */
function ownLockText(terms: SocialPresaleDetail["terms"]): string | null {
  const lock = terms?.buyer_vesting;
  if (lock) return `You vest ${vestingDurationText(Number(lock.duration_ms))}`;
  return terms && lock === undefined ? "Your lock unknown" : null;
}

/** What a sale's read adds to its preview on Home. The Risk is the presale page's own (`saleCheckStats`), over the backers the row counts. */
export function saleFacts(detail: SocialPresaleDetail, entry: SocialPresaleViewerEntry | null, nowMs: number, counted?: number): SaleFacts {
  const { checks, level } = judgedChecks(saleCheckStats(detail, counted), "none");
  const opensMs = detail.terms?.public_buy?.from_ms;
  return {
    line: raiseLine(detail, nowMs),
    openToAll: opensMs !== undefined && opensMs <= nowMs,
    price: figureOf(checks, "launch"),
    pool: figureOf(checks, "liq"),
    team: figureOf(checks, "dev"),
    top10: figureOf(checks, "top10"),
    yours: ownLockText(detail.terms),
    backers: backerLines(detail, entry, nowMs),
    level: level ? RISK_WORD[level] : UNRATED,
    reason: levelReason(checks, level),
  };
}
