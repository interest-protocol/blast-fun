"use client";

import { AccountMenu } from "./AccountMenu.tsx";
import { BlastMenuTrigger, useMenuHandle } from "./BlastMenu.tsx";
import { IconButton } from "./Button.tsx";
import { LaunchesScreenExample } from "./blocks/home/phone/example-phone-screen.tsx";
import type { ShellViewer } from "./shell-viewer.ts";
import { ShellAvatar } from "./ShellAvatar.tsx";
import styles from "./AccountMenuFrame.module.css";

const KAI: ShellViewer = { accountId: "a-kai", callsign: "kaimoreno", displayName: "Kai Moreno", avatarUrl: null, verified: true };

const nothing = () => undefined;

/** The account menu behind the avatar, from the tab bar's last slot over the phone Home: on a phone it docks to the bottom as a sheet and dims the page. */
export function AccountMenuFrame() {
  const handle = useMenuHandle<undefined>();
  return (
    <>
      <LaunchesScreenExample
        profile={(
          <BlastMenuTrigger handle={handle} render={<IconButton aria-label="Account menu" className={styles.trigger} size="touch" />}>
            <ShellAvatar size={32} viewer={KAI} />
          </BlastMenuTrigger>
        )}
      />
      <AccountMenu
        handle={handle}
        onCycleTheme={nothing}
        onFeedback={nothing}
        onInvites={nothing}
        onLogOut={nothing}
        onProfile={nothing}
        onSettings={nothing}
        theme="dark"
        viewer={KAI}
      />
    </>
  );
}
