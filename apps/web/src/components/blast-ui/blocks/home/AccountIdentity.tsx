import { AvatarBall } from "../../kit/AvatarBall.tsx";
import type { ShellViewer } from "../../shell-viewer.ts";
import styles from "./AccountIdentity.module.css";

/** One Blast identity above the menu actions, independent of the selected signer. */
export function AccountIdentity({ viewer, id }: Readonly<{ viewer?: ShellViewer; id?: string }>) {
  if (!viewer?.callsign) return null;
  const handle = "@" + viewer.callsign;
  const name = viewer.displayName?.trim();
  const showName = name && name !== viewer.callsign && name !== handle;
  return (
    <div className={styles.identity} id={id}>
      <AvatarBall decorative name={name || viewer.callsign} src={viewer.avatarUrl} toneKey={viewer.callsign} />
      <div className={styles.labels}>
        <strong dir="auto">{showName ? name : handle}</strong>
        {showName && <span>{handle}</span>}
      </div>
    </div>
  );
}
