import { CopyAddress } from "../../CopyAddress.tsx";
import { KitButtonLink } from "../../kit/KitButton.tsx";
import styles from "./PromoteLink.module.css";

/**
 * In a coin's header: the way down to the page's Promote card
 * (`CoinPromotions`), and the coin's own short link, copied in one press.
 * Promote comes first, so a name that arrives late does not move it.
 */
export function PromoteLink({ name = null }: Readonly<{ name?: Readonly<{ name: string; /** The full link the name copies. */ url: string }> | null }>) {
  return <>
    <KitButtonLink href="#promote" variant="text" size="xs">Promote</KitButtonLink>
    {name ? <span className={styles.link}><CopyAddress inline fullValueTip value={name.url} name={name.name} copyLabel="Copy coin link" /></span> : null}
  </>;
}
