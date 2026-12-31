import type { KitExample } from "../../../kit/catalog/example.ts";
import { WellMark } from "./PostParts.tsx";
import styles from "./example-posts.module.css";

const COIN = { symbol: "AUG", logo: null, toneKey: "0xaug::august::AUGUST" };

const examples: KitExample[] = [
  { id: "post-well-mark", title: "Coin art of a well: desktop, phone", frame: "both",
    render: () => <div className={styles.wells}><WellMark coin={COIN} frame="desktop" /><WellMark coin={COIN} frame="phone" /></div> },
];

export default examples;
