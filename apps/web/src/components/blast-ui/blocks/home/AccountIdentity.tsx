import { AvatarBall } from "../../kit/AvatarBall.tsx";
import type { ShellViewer } from "../../shell-viewer.ts";
import styles from "./AccountIdentity.module.css";

/** One Blast identity above the menu actions, independent of the selected signer. */
export function AccountIdentity({ viewer }: Readonly<{ viewer?: ShellViewer }>) {
  if (!viewer?.callsign) return null;
  const handle = "@" + viewer.callsign;
  const name = viewer.displayName?.trim();
  return (
    <div className={styles.identity}>
      <AvatarBall decorative name={name || viewer.callsign} src={viewer.avatarUrl} toneKey={viewer.callsign} />
      <div className={styles.labels}>
        <strong dir="auto">{name || handle}</strong>
        {name && name !== handle && <span>{handle}</span>}
      </div>
    </div>
  );
}
