import { SkeletonText as Text } from "#web/components/blast-ui/Skeleton.tsx";
import styles from "../creator-earnings/CreatorEarnings.module.css";
import own from "./LaunchRewards.module.css";

function Amounts() {
  return (
    <span className={styles.amounts}>
      <span className="num">
        <Text>123.456 COIN</Text>
      </span>
      <span className="num">
        <Text>0.123 SUI</Text>
      </span>
    </span>
  );
}

function CoinName() {
  return (
    <div className={styles.name}>
      <span className={styles.skeletonMark} />
      <span>
        <b>
          <Text>Launch coin</Text>
        </b>
        <span>
          <Text>COIN · Live</Text>
        </span>
      </span>
    </div>
  );
}

/** Match the single-line cap action and destination wallet while discovery is pending. */
export function CreatorRightsSkeleton({ label, silent = false }: Readonly<{ label: string; silent?: boolean }>) {
  return (
    <div className={own.pendingCaps} aria-hidden={silent || undefined} aria-busy={silent ? undefined : true}
      role={silent ? undefined : "status"} aria-label={silent ? undefined : label}>
      <CoinName />
      <span className={styles.skeletonButton} aria-hidden="true" />
    </div>
  );
}

/** A launch fee row while its read is pending: the coin, Earned, Claimed and Unclaimed in their columns, and Claim's place. */
export function LaunchRewardsSkeleton({ label, silent = false }: Readonly<{ label: string; silent?: boolean }>) {
  return (
    <div aria-busy={silent ? undefined : true} aria-hidden={silent || undefined} aria-label={silent ? undefined : label} className={own.fee} role={silent ? undefined : "status"}>
      <CoinName />
      <dl aria-hidden="true" className={own.figures}>
        {["Earned", "Claimed", "Unclaimed"].map((figure) => (
          <div data-figure={figure === "Unclaimed" ? "outstanding" : undefined} key={figure}>
            <dt><Text>{figure}</Text></dt>
            <dd><Amounts /></dd>
          </div>
        ))}
      </dl>
      <div className={own.feeClaim}><span className={styles.skeletonButton} aria-hidden="true" /></div>
    </div>
  );
}
