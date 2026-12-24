import { ChevronDownIcon } from "./Icons.tsx";
import styles from "./Controls.module.css";

/** Internal adornment: selects and disclosures share one glyph (the System board's chevron, stroke 2) and protected size. */
export function ControlChevron() {
  return <span aria-hidden="true" className={styles.disclosureIcon} data-ui-chevron="">
    <ChevronDownIcon strokeWidth={2} />
  </span>;
}
