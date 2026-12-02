import { Button } from "../../Button";
import { ControlChevron } from "../../ControlChevron";
import styles from "./ShowMore.module.css";

/** "Show more" under a list: a quiet full-width row whose chevron dips on hover. */
export function ShowMore({ onClick, label = "Show more" }: Readonly<{ onClick: () => void; label?: string }>) {
  return <Button className={styles.more} data-slot="show-more" onClick={onClick} size="sm" variant="ghost">
    {label}<ControlChevron />
  </Button>;
}
