import { bpsPercent } from "@blast/core/lib/bps.ts";
import { atomsGrouped, HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import type { LaunchRewards } from "@blast/core/modules/launchpad-contract/rewards.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { SpinnerRow } from "../../kit/Spinner.tsx";
import { CopyValue } from "../../kit/CopyValue.tsx";
import { feeDestinations } from "./fee-destinations.ts";
import type { FeeUnits } from "./fee-amount.ts";
import { compactTradeValue } from "./trade-value.ts";
import styles from "./FeeDestinations.module.css";

const ZERO = BigInt(0);
const ALL_BPS = BigInt(10_000);

/** `hidden`: the viewer earns from these fees and hides their balances. Every amount goes, as any one of them with its percent gives the rest. */
type Units = Readonly<{ scale: number; symbol: string; hidden?: boolean }>;
function Amount({ value, unit }: Readonly<{ value: bigint; unit: Units }>) {
  if (unit.hidden) return <span className={styles.value}>{HIDDEN_AMOUNT} {unit.symbol}</span>;
  const exact = atomsGrouped(value, unit.scale);
  if (exact.length <= 9) return <span className={styles.value}>{exact} {unit.symbol}</span>;
  return <CopyValue label="fee amount" value={exact + " " + unit.symbol}>
    <span className={styles.value}>{compactTradeValue({ n: value, scale: unit.scale }, unit.symbol)}</span>
  </CopyValue>;
}

function Split({ split, unit }: Readonly<{ split: NonNullable<ReturnType<typeof feeDestinations>>; unit: Units }>) {
  return <section className={styles.asset} aria-label={unit.symbol + " fees"}>
    <h3><Amount unit={unit} value={split.total} /></h3>
    <svg viewBox="0 0 10000 10" preserveAspectRatio="none" aria-hidden="true">
      {split.parts.map(part => <rect key={part.key} data-part={part.key} x={part.start} width={part.width} height="10" />)}
    </svg>
    <dl>{split.parts.map(part => <div data-part={part.key} key={part.key}>
      <dt>{part.label}</dt>
      <dd><span>{part.bps === ZERO ? "<0.01%" : part.bps === ALL_BPS && part.amount < split.total ? ">99.99%" : bpsPercent(part.bps)}</span>
        <Amount unit={unit} value={part.amount} />
      </dd>
    </div>)}</dl>
  </section>;
}

type Totals = Readonly<{ rewards: LaunchRewards; quote: Units | null; meme: Units | null }>;

function Buybacks({ rewards, quote, meme }: Totals) {
  const buyback = rewards.vault?.deployed.buyback;
  if (!buyback || (!buyback.quoteSpent && !buyback.memeBurned)) return null;
  return <dl className={styles.burn}>
      {buyback.quoteSpent > ZERO && quote && <div><dt>Spent on buybacks</dt><dd><Amount value={buyback.quoteSpent} unit={quote} /></dd></div>}
      {buyback.memeBurned > ZERO && meme && <div><dt>Burned</dt><dd><Amount value={buyback.memeBurned} unit={meme} /></dd></div>}
  </dl>;
}

function assetSplit(split: ReturnType<typeof feeDestinations>, unit: Units | null) {
  return split && split.total > ZERO && unit ? { split, unit } : null;
}

function feeView(rewards: LaunchRewards, units: FeeUnits, graduated: boolean, hidden?: boolean) {
  const migrated = graduated || !!rewards.vault;
  const waiting = migrated && !rewards.vault;
  const quote = waiting ? null : feeDestinations(rewards, "quote");
  const meme = waiting ? null : feeDestinations(rewards, "meme");
  const quoteUnit = units.quoteDecimals === null ? null : { symbol: units.quoteSymbol, scale: units.quoteDecimals, hidden };
  const memeUnit = units.memeDecimals === null ? null : { symbol: units.symbol, scale: units.memeDecimals, hidden };
  const missing = !quote || !meme || (quote.total > ZERO && !quoteUnit) || (meme.total > ZERO && !memeUnit);
  const notice = waiting ? "Pool totals aren’t available yet."
    : missing ? "Some fee totals couldn’t be verified."
    : quote.total === ZERO && meme.total === ZERO ? "No trading fees recorded yet." : null;
  return {
    migrated, notice, quoteUnit, memeUnit,
    quoteSplit: assetSplit(quote, quoteUnit),
    memeSplit: assetSplit(meme, memeUnit),
  };
}

function LaunchAmounts({ rewards, quote, meme }: Totals) {
  const sources = [
    { label: "Creator · curve fees", balance: rewards.creator },
    { label: (rewards.partner ? "Blast & partner" : "Blast") + " · curve and graduation", balance: rewards.protocol },
  ].filter(({ balance }) => (quote && balance.quote.accrued > ZERO) || (meme && balance.meme.accrued > ZERO));
  if (!sources.length) return null;
  return <dl className={styles.burn}>
    {sources.map(({ label, balance }) => <div key={label}>
      <dt>{label}</dt>
      <dd>
        {quote && balance.quote.accrued > ZERO && <Amount value={balance.quote.accrued} unit={quote} />}
        {meme && balance.meme.accrued > ZERO && <Amount value={balance.meme.accrued} unit={meme} />}
      </dd>
    </div>)}
  </dl>;
}

/** Cumulative trading fees, excluding the separate one-off creation charge. */
export function FeeDestinations({ rewards, units, graduated, hidden, retry, fetching }: Readonly<{
  rewards?: LaunchRewards; units: FeeUnits; graduated: boolean; hidden?: boolean; retry?: () => void; fetching?: boolean;
}>) {
  if (retry) return <p role="status">Fee totals couldn’t load <KitButton variant="text" loading={!!fetching}
    loadingLabel="Checking totals" onClick={retry}>Try again</KitButton></p>;
  if (!rewards) return <SpinnerRow label="Loading fee totals" />;
  const { migrated, notice, quoteSplit, memeSplit, quoteUnit, memeUnit } = feeView(rewards, units, graduated, hidden);
  return <section className={styles.totals} aria-label="Fee allocation">
    <h2>{migrated ? "Pool fees collected" : "Curve fees collected"}</h2>
    {notice && <p role="status">{notice}</p>}
    <div className={styles.assets}>
      {quoteSplit && <Split {...quoteSplit} />}
      {memeSplit && <Split {...memeSplit} />}
    </div>
    <Buybacks rewards={rewards} quote={quoteUnit} meme={memeUnit} />
    {migrated && <LaunchAmounts rewards={rewards} quote={quoteUnit} meme={memeUnit} />}
  </section>;
}
