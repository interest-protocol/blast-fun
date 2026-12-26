import clsx from "clsx";
import { FollowingIcon, PieIcon } from "../../Icons.tsx";
import { Chip } from "../../kit/Chip.tsx";
import controls from "../../kit/Toolbar.module.css";
import styles from "./LaunchFilterControls.module.css";

type Props = Readonly<{
  held: boolean;
  followed: boolean;
  onHeld: () => void;
  onFollowed: () => void;
}>;

/** Independent filters: the coins in this wallet, and the ones you follow or people you follow bought lately. */
export function LaunchFilterControls({ held, followed, onHeld, onFollowed }: Props) {
  const chip = clsx(controls.filter, styles.chip);
  return (
    <div role="group" aria-label="Filter launches" className={styles.filters}>
      <Chip className={chip} aria-label="Positions" pressed={held} title="Coins you hold in this wallet"
        onClick={onHeld}><PieIcon /><span>Positions</span></Chip>
      <Chip className={chip} aria-label="Following" pressed={followed} title="Coins you follow, and coins people you follow bought in the last 24 hours"
        onClick={onFollowed}><FollowingIcon /><span>Following</span></Chip>
    </div>
  );
}
