import styles from "./Leaderboard.module.css";
import { WalletIcon } from "#web/components/blast-ui/Icons";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall";

export type FaceIdentity = Readonly<{
  /** The name shown beside the face: its first letter stands in for a missing picture. */
  name: string;
  callsign: string | null;
  avatarUrl: string | null;
}>;

// Use only the published identity. The leaderboard never carries an address,
// so an unnamed row has no wallet to tint: it shows the wallet sign in grey.
export function Face({ name, callsign, avatarUrl }: FaceIdentity) {
  return (
    <span className={styles.walletFace} aria-hidden="true">
      {callsign || avatarUrl ? (
        <AvatarBall
          decorative
          size="sm"
          name={name.replace(/^@/, "")}
          src={avatarUrl}
          toneKey={callsign ?? undefined}
        />
      ) : (
        <WalletIcon />
      )}
    </span>
  );
}
