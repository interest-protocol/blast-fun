import { ago, personName, quoteOf, readsInCoin, servedUsd, shortAddress, shortDollars } from "@blast/core/web/format.ts";
import { vestingDurationText } from "@blast/core/web/contracts/vesting.ts";
import { saleShort } from "@blast/core/modules/presale/presentation.ts";
import type { SocialPresaleBacker, SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";
import { RISK_WORD } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import type { SaleBackerLine, SaleFacts } from "#web/components/blast-ui/blocks/home/desktop/PresaleDetails.tsx";
import { followedBackerRows } from "#web/components/presale-pages/followed-backers.ts";
import { judgedChecks, levelReason } from "../../bonding/coin-risk.ts";
import { saleCheckStats } from "../../bonding/sale-checks.ts";

/** The level of a sale or a coin nothing could be read of. */
const UNRATED = "Unrated";

/** A preview whose read did not answer: every figure is unknown, and nothing says "Low". */
export const UNREAD_SALE: SaleFacts = {
  openToAll: false, price: null, team: null, yours: null, backers: [], level: UNRATED, reason: null,
};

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

/** When a backer gets their own coins. A lock nobody read says that it is unknown, never "at launch". */
function ownCoinsText(terms: SocialPresaleDetail["terms"]): string | null {
  if (!terms) return null;
  const lock = terms.buyer_vesting;
  if (lock === undefined) return "Lock unknown";
  if (!lock) return "At launch";
  const cliff = Number(lock.cliff_ms);
  return `Vest ${vestingDurationText(Number(lock.duration_ms))}${cliff > 0 ? `, cliff ${vestingDurationText(cliff)}` : ""}`;
}

/** What a sale's read adds to its preview on Home. The Risk is the presale page's own (`saleCheckStats`), over the backers the row counts. */
export function saleFacts(detail: SocialPresaleDetail, entry: SocialPresaleViewerEntry | null, nowMs: number, counted?: number): SaleFacts {
  const stats = saleCheckStats(detail, counted);
  const { checks, level } = judgedChecks(stats, "none");
  const opensMs = detail.terms?.public_buy?.from_ms;
  return {
    openToAll: opensMs !== undefined && opensMs <= nowMs,
    price: stats.launch?.text ?? null,
    team: stats.dev?.text ?? null,
    yours: ownCoinsText(detail.terms),
    backers: backerLines(detail, entry, nowMs),
    level: level ? RISK_WORD[level] : UNRATED,
    reason: levelReason(checks, level),
  };
}
