import styles from "./MapRing.module.css";

/** The group hues, largest group first. Every smaller group shares `rest`. */
export const SERIES = ["1", "2", "3", "4"] as const;
/** Colours an element by its `data-series`. */
export const seriesTone = styles.series;
