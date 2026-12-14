import styles from "./Leaderboard.module.css";
import { UserIcon } from "#web/components/blast-ui/Icons";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall";
import type { Player } from "./scores";

// Use only the identity published by Smart Money. Anonymous wallets share
// the same silhouette and raised surface as Blast's activity list.
export function Face({ p }: { p: Player }) {
  return (
    <span className={styles.walletFace} aria-hidden="true">
      {p.callsign || p.avatarUrl ? (
        <AvatarBall
          decorative
          size="sm"
          name={p.callsign || ""}
          src={p.avatarUrl}
          tone="neutral"
        />
      ) : (
        <UserIcon />
      )}
    </span>
  );
}
