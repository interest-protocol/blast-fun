import clsx from "clsx";

import { LockIcon } from "./ProfileIcons";

import styles from "./Profile.module.css";

/**
 * What a visitor sees where the money would be on a private account (canonical UI §6.2).
 *
 * Deliberately not a zero, a skeleton or an empty board: a private account's figures are not the
 * visitor's to see, and a page that showed an empty Positions table would imply the account has
 * none. Its own component so it can be photographed at every width beside the cases that do show
 * figures, without the contexts the whole screen needs.
 */
export function ProfilePrivateNote() {
  return (
    <div className={clsx("card", styles.privateNote)}>
      <span className={styles.ico}>
        <LockIcon />
      </span>
      <b>This account is private</b>
      <span>Their actions don&apos;t appear on Blast.</span>
    </div>
  );
}
