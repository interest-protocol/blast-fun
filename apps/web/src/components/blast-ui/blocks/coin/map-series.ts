import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import styles from "./MapRing.module.css";

/** The group hues, largest group first and in Blast's pink. Every smaller group shares `rest`. */
export const SERIES = ["2", "1", "3", "4"] as const;
/** Colours an element by its `data-series`. */
export const seriesTone = styles.series;

/** Hue by share rank: the four largest groups get the data series in order, the rest one neutral. */
export function seriesByCluster(links: CoinLinks): ReadonlyMap<number, string> {
  const ranked = [...links.clusters].sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : a.id - b.id));
  return new Map(ranked.map((cluster, rank) => [cluster.id, SERIES[rank] ?? "rest"]));
}
