import { Button } from "../../Button";
import { SearchIcon } from "../../Icons";
import styles from "./SearchTrigger.module.css";

/**
 * A search field that opens the search sheet: the glass, the placeholder and the "/" key, as one
 * button. Typing happens in the sheet, so the page never holds a second search state.
 */
export function SearchTrigger({ placeholder, onOpen }: Readonly<{ placeholder: string; onOpen: () => void }>) {
  return <Button aria-haspopup="dialog" aria-keyshortcuts="/" className={styles.field} data-slot="search-trigger" onClick={onOpen}>
    <SearchIcon />
    <span className={styles.placeholder}>{placeholder}</span>
    <kbd aria-hidden="true" className={styles.key}>/</kbd>
  </Button>;
}
