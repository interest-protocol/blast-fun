import clsx from "clsx";

import { BlastMenuLinkItem } from "../../BlastMenu.tsx";
import { ChevronIcon } from "../../Icons.tsx";
import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { RouteLink } from "../../NavigationLink.tsx";
import type { ShellViewer } from "../../shell-viewer.ts";
import styles from "./AccountIdentity.module.css";

/**
 * One Blast identity above the menu actions, independent of the selected signer. With `href` the
 * whole row is the menu's way to the viewer's profile (a chevron says it goes somewhere), so the
 * profile is the first row rather than an item below the wallets. Without it the row only names
 * the account (the wallet picker). Its class is not `.mm-i`, so the desktop menu still opens on
 * the active wallet.
 */
export function AccountIdentity({ viewer, id, href, className }: Readonly<{ viewer?: ShellViewer; id?: string; href?: string | null; className?: string }>) {
  if (!viewer?.callsign) return null;
  const handle = "@" + viewer.callsign;
  const name = viewer.displayName?.trim();
  const showName = name && name !== viewer.callsign && name !== handle;
  const face = <>
    <AvatarBall decorative name={name || viewer.callsign} src={viewer.avatarUrl} toneKey={viewer.callsign} />
    <div className={styles.labels}>
      <strong dir="auto">{showName ? name : handle}</strong>
      {showName && <span>{handle}</span>}
    </div>
  </>;
  if (!href) return <div className={clsx(styles.identity, styles.static, className)} id={id}>{face}</div>;
  return (
    <div className={clsx(styles.identity, className)} id={id}>
      <BlastMenuLinkItem aria-label={"Your profile, " + (showName ? name + ", " + handle : handle)}
        className={styles.link} closeOnClick render={<RouteLink href={href} prefetch />}>
        {face}
        <ChevronIcon className={styles.chevron} />
      </BlastMenuLinkItem>
    </div>
  );
}
