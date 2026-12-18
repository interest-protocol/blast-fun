import styles from "./Leaderboard.module.css";
import { UserIcon } from "#web/components/blast-ui/Icons";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall";

export type FaceIdentity = Readonly<{
  callsign: string | null;
  avatarUrl: string | null;
}>;

// Use only the published identity. Anonymous wallets share the same
// silhouette and raised surface as Blast's activity list.
export function Face({ callsign, avatarUrl }: FaceIdentity) {
  return (
    <span className={styles.walletFace} aria-hidden="true">
      {callsign || avatarUrl ? (
        <AvatarBall
          decorative
          size="sm"
          name={callsign || ""}
          src={avatarUrl}
          tone="neutral"
        />
      ) : (
        <UserIcon />
      )}
    </span>
  );
}
