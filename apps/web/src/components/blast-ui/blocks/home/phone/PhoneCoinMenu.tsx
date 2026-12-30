"use client";

import { useRef, type MouseEvent, type ReactNode, type Ref } from "react";

import { UserIcon } from "../../../Icons.tsx";
import { BoardAction } from "../../../kit/BoardAction.tsx";
import { KitSheet, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { HeaderAccount, type HeaderAccountProps } from "./PhoneHeader.tsx";
import { PhoneTabBar, type PhoneTabBarProps } from "./PhoneTabBar.tsx";
import styles from "./PhoneCoinMenu.module.css";

/**
 * What a phone's coin page leaves out so the coin has the whole screen, in one sheet from its Menu button: the
 * balance, the Top 10, the recent coins and the five buttons, each drawn by the part other pages show it with. A
 * place or a sheet of its own closes this one.
 */
export function PhoneCoinMenu({ open, onOpenChange, account, topTen, recentRef, tabs, face, onProfile }: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: HeaderAccountProps;
  /** The live strip; it reads only while the sheet is open. */
  topTen: ReactNode;
  /** Where the coin page puts its recent coins. */
  recentRef: Ref<HTMLDivElement>;
  tabs: Omit<PhoneTabBarProps, "profile" | "inSheet">;
  /** The reader's picture on the Profile button. */
  face?: ReactNode;
  onProfile: () => void;
}>) {
  // The next window takes the focus itself; only a plain close gives it back to Menu.
  const leaving = useRef(false);
  const leave = (next?: () => void) => next && (() => {
    leaving.current = true;
    onOpenChange(false);
    next();
  });
  const follow = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest("a[href]") && !event.defaultPrevented) onOpenChange(false);
  };
  return <KitSheet open={open} onOpenChange={(next) => { leaving.current = false; onOpenChange(next); }}>
    <KitSheetPopup aria-label="Menu" className={styles.sheet} finalFocus={() => !leaving.current}>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- Hears its links' own clicks, which the keyboard makes too. */}
      <div className={styles.rows} onClick={follow}>
        <div className={styles.portfolio}>
          <span>Portfolio</span>
          <HeaderAccount {...account} onSignIn={leave(account.onSignIn)} onWallet={leave(account.onWallet)} />
        </div>
        <div className={styles.strip}>{topTen}</div>
        <div className={styles.recent} ref={recentRef} />
        <PhoneTabBar {...tabs} inSheet onSearch={leave(tabs.onSearch)} onSwap={leave(tabs.onSwap)!}
          profile={<BoardAction surface="profileTab" aria-haspopup="menu" aria-label="Profile menu" className={styles.profile} onClick={leave(onProfile)}>{face ?? <UserIcon size={24} />}</BoardAction>} />
      </div>
    </KitSheetPopup>
  </KitSheet>;
}
