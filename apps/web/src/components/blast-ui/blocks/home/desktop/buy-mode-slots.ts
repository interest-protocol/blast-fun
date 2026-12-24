import styles from "./BuyMode.module.css";

/** What a coin gives Blast mode to work with: its picture, its name, and the block whose first line is the name line. */
export const buyModeSlots = { picture: styles.picture, name: styles.name, lines: styles.lines } as const;
