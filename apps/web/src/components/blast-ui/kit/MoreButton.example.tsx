import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import type { KitExample } from "./catalog/example.ts";
import { MoreButton } from "./MoreButton.tsx";
import styles from "./MoreButton.example.module.css";

const examples: KitExample[] = [
  // The phone board's Trending list, ending in "More" (`.tr-more` adds the gap under the card).
  { id: "more-button", title: "More, under a list", frame: "phone", height: 100, render: () => <div className={styles.lane}><MoreButton className={kitSlots.trendingMore} /></div> },
  { id: "more-button-busy", title: "More, loading the next rows", frame: "phone", height: 100, render: () => <div className={styles.lane}><MoreButton busy className={kitSlots.trendingMore} /></div> },
];

export default examples;
