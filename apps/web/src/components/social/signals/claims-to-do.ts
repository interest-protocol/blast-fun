import type { CreatorEarning, CreatorVesting } from "@blast/core/web/contracts/creator-earnings.ts";
import type { MePresalePosition } from "@blast/core/web/contracts/profile-page.ts";
import { vestingAmounts, vestingPath } from "@blast/core/modules/vesting/model.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { atomsValue, shortQty } from "@blast/core/web/format.ts";
import { CLAIMS_PATH } from "#web/components/blast-ui/nav.ts";
import type { DirectoryRow } from "#web/lib/vesting/directory.ts";
import type { PendingCreatorClaim, WalletLaunchReward } from "#web/modules/launchpad-contract/browser-rewards.ts";
import { quoteSymbol } from "../../launchpad/discovery/discovery-model.ts";
import { creatorCapsClaimTarget, type ClaimTarget } from "../claim/claims.ts";
import { allocationTarget, creatorTarget, quoteTypeOf } from "../creator-earnings/earning-claims.ts";
import { combined, rowClaimTarget, settled } from "../launch-rewards/launch-ledgers.ts";
import { positionView } from "../profile/profile-model.ts";
import type { ToDo } from "./signals-model.ts";

/** A coin's dollars now, or null while unknown. */
export type RateOf = (coinType: string | null | undefined) => number | null;
type Part = Readonly<{ amount: number | null; symbol: string; type?: string | null }>;

const typeSymbol = (coinType: string) => coinType.split("::").at(-1) ?? coinType;
const someOf = (parts: readonly Part[]) => parts.filter(({ amount }) => amount !== null && amount > 0);

/** What the parts are worth: null when none of them has a price, a floor when only some do. */
function worth(parts: readonly Part[], rateOf: RateOf): Pick<ToDo, "usd" | "floor"> {
  const some = someOf(parts);
  const known = some.flatMap(({ amount, type }) => {
    const rate = rateOf(type);
    return rate === null ? [] : [amount! * rate];
  });
  return { usd: known.length ? known.reduce((sum, usd) => sum + usd, 0) : null, floor: known.length < some.length };
}

/** A short amount; one too small to show is never "0". */
const amountOf = (amount: number) => { const text = shortQty(amount); return text === "0" ? "<0.1" : text; };

/** Everything a claim or a payout holds: "12.5 SUI + 1.2M FERRO". */
export const amountText = (parts: readonly Part[]) => someOf(parts).map(({ amount, symbol }) => `${amountOf(amount!)} ${symbol}`).join(" + ");

type Claim = Pick<ToDo, "mark" | "name" | "detail" | "usd" | "floor" | "href"> & Readonly<{ target: ClaimTarget }>;
const claimRow = ({ target, ...row }: Claim): ToDo => ({ ...row, key: target.key, isNew: false, act: { kind: "claim", target } });

/** A presale launch's collectible fees and what its launch left over. */
export function earningToDo(row: CreatorEarning, rateOf: RateOf): readonly ToDo[] {
  const mark = { key: row.presale_id, coinType: null, symbol: row.symbol, icon: row.icon_url || null };
  const claim = (name: string, amounts: Readonly<{ meme: string; quote: string }> | null | undefined, kind: "collect_fees" | "claim_residuals") => {
    const parts: Part[] = amounts ? [
      { amount: Number(amounts.quote), symbol: row.quote_symbol, type: quoteTypeOf(row.quote_symbol) }, { amount: Number(amounts.meme), symbol: row.symbol, type: null },
    ] : [];
    return someOf(parts).length ? [claimRow({ mark, name, detail: amountText(parts), ...worth(parts, rateOf), href: CLAIMS_PATH, target: creatorTarget(row, kind) })] : [];
  };
  return [
    ...claim("Creator fees", row.collection_status === "ready" ? row.collect : null, "collect_fees"),
    ...claim("Launch leftovers", row.residuals, "claim_residuals"),
  ];
}

/**
 * A curve launch's creator fees, for the wallet that holds its fee cap, or for its creator while the
 * caps still wait on the launch (`capsWallet`): that one claim takes the caps and the fees together.
 */
export function feeToDo(row: WalletLaunchReward, rateOf: RateOf, capsWallet: string | null = null): readonly ToDo[] {
  const total = combined(row);
  if (settled(total) || (row.entitledBy !== "curve_fee_cap" && capsWallet === null)) return [];
  const symbol = row.symbol ?? typeSymbol(row.coin);
  const parts: Part[] = [
    { amount: atomsValue(total.quote.outstanding.toString(), row.quoteDecimals), symbol: quoteSymbol(row.quote), type: row.quote },
    { amount: atomsValue(total.meme.outstanding.toString(), row.memeDecimals), symbol, type: row.coin },
  ];
  return [claimRow({
    mark: { key: row.launchId, coinType: row.coin, symbol, icon: row.iconUrl }, name: "Creator fees", detail: amountText(parts), ...worth(parts, rateOf),
    href: coinPagePath(row.coin), target: row.entitledBy === "curve_fee_cap" ? rowClaimTarget(row, row.name ?? symbol) : creatorCapsClaimTarget({ launchId: row.launchId, name: symbol }, capsWallet!),
  })];
}

/** A finished presale's tokens or refund. */
export function presaleToDo(position: MePresalePosition, now: number): readonly ToDo[] {
  const { claim, value } = positionView(position, false, now);
  if (!claim) return [];
  const { presale, committed_usd } = position;
  const refund = presale.status === "cancelled";
  return [claimRow({
    mark: { key: presale.presale_id, coinType: null, symbol: presale.symbol, icon: presale.icon_url || null },
    name: refund ? "Refund" : "Presale tokens", detail: refund ? value : `You put in ${value}`,
    // Tokens are worth what they trade at, never what went in.
    usd: refund && committed_usd !== null ? Number(committed_usd) : null, floor: !refund || committed_usd === null, href: presalePath(presale.presale_id), target: claim,
  })];
}

/** A launch's creator rights. Without a wallet to hold them, setting one up comes first. */
export function capsToDo(row: Pick<PendingCreatorClaim, "launchId" | "coin" | "iconUrl" | "symbol">, wallet: string | null, href: string): ToDo {
  const symbol = row.symbol ?? typeSymbol(row.coin);
  const target = creatorCapsClaimTarget({ launchId: row.launchId, name: symbol }, wallet ?? undefined);
  const claim = claimRow({ mark: { key: row.launchId, coinType: row.coin, symbol, icon: row.iconUrl }, name: "Creator rights", detail: "Earn its fees, edit its details", usd: null, href, target });
  return wallet ? claim : { ...claim, act: { kind: "wallet" } };
}

/** Unlocked coins, claimed on the schedule's own page. */
export function unlockToDo(row: DirectoryRow, now: bigint, rateOf: RateOf): ToDo {
  const symbol = row.coin_symbol ?? typeSymbol(row.coin_type);
  const parts: Part[] = [{ amount: atomsValue(String(vestingAmounts(row, now)?.releasable ?? ""), row.coin_decimals), symbol, type: row.coin_type }];
  return {
    key: `vesting:${row.schedule_id}`, isNew: false, mark: { key: row.coin_type, coinType: row.coin_type, symbol, icon: row.coin_icon_url }, name: "Vesting",
    detail: amountText(parts) || "Unlocked", ...worth(parts, rateOf), href: vestingPath(row.schedule_id), act: { kind: "open" },
  };
}

/** A creator's share of a sale, unlocked. */
export function allocationToDo(row: CreatorVesting): readonly ToDo[] {
  const detail = amountText([{ amount: Number(row.claimable), symbol: row.symbol, type: null }]);
  return detail ? [claimRow({
    mark: { key: row.presale_id, coinType: null, symbol: row.symbol, icon: null }, name: "Vesting", detail, usd: null, floor: true, href: CLAIMS_PATH, target: allocationTarget(row),
  })] : [];
}

/** The largest first within one kind of claim; the kinds keep the order they are read in. */
export function largestFirst(rows: readonly ToDo[]): readonly ToDo[] {
  return rows.toSorted((a, b) => (b.usd ?? 0) - (a.usd ?? 0));
}
