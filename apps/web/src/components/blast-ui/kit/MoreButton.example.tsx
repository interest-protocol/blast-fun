import type { KitExample } from "./catalog/example.ts";
import { MoreButton } from "./MoreButton.tsx";
import styles from "./MoreButton.example.module.css";

const examples: KitExample[] = [
  // The phone board's Trending list, ending in "More" (`.tr-more` adds the gap under the card).
  { id: "more-button", title: "More, under a list", frame: "phone", height: 100, render: () => <div className={styles.lane}><MoreButton className="tr-more" /></div> },
  { id: "more-button-busy", title: "More, loading the next rows", frame: "phone", height: 100, render: () => <div className={styles.lane}><MoreButton busy className="tr-more" /></div> },
];

export default examples;
