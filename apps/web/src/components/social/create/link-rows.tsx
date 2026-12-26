import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import styles from "./review-parts.module.css";

/** The letters a link has beside its name on a small phone. A longer one is read whole under it, as an address is. */
const LINK_ROOM = 24;

/** Links as they are published; one that was not given has no row. */
export function linkRows(links: readonly (readonly [label: string, value: string | null | undefined])[]): readonly FormFact[] {
  return links.flatMap(([label, value]) => (value ? [{ label, value: <span className={styles.link}>{value}</span>, ...(value.length > LINK_ROOM && { wide: true as const }) }] : []));
}
