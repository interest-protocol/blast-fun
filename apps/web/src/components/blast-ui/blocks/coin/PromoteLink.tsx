import { CopyAddress } from "../../CopyAddress.tsx";
import { KitButtonLink } from "../../kit/KitButton.tsx";
import styles from "./PromoteLink.module.css";

/**
 * In a coin's header: the way down to the page's Promote card (`CoinPromotions`). It stands before the icons,
 * whose right edge is fixed, so they stay where they are whether it comes or not. `held` keeps its room, unseen, while the
 * page does not know yet whether it has that card.
 */
export function PromoteLink({ held = false }: Readonly<{ held?: boolean }>) {
  if (held) return <span aria-hidden="true" className={styles.held} inert><KitButtonLink href="#promote" size="sm">Promote</KitButtonLink></span>;
  return <KitButtonLink href="#promote" size="sm">Promote</KitButtonLink>;
}

/** The coin's own bought name, copied as its full link in one press. */
export function CoinNameLink({ name, url }: Readonly<{ name: string; url: string }>) {
  return <span className={styles.link}><CopyAddress inline fullValueTip value={url} name={name} copyLabel="Copy coin link" /></span>;
}
