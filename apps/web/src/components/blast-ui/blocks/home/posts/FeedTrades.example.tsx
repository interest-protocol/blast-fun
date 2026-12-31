import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { feedTrades } from "./example-feed.tsx";
import { FeedTradesExample } from "./FeedTrades.example.client.tsx";
import styles from "./example-posts.module.css";

const examples: KitExample[] = [
  { id: "feed-trades-desktop", title: "Trades between theses, the rest folded", frame: "desktop", height: 320, render: () => <div className={styles.card}><FeedTradesExample rows={feedTrades("desktop")} /></div> },
  { id: "feed-trades-open", title: "Opened", frame: "desktop", height: 440, render: () => <div className={styles.card}><FeedTradesExample open rows={feedTrades("desktop")} /></div> },
  { id: "feed-trades-card", title: "Among a grid's cards", frame: "desktop", height: 360, render: () => <div className={styles.card}><FeedTradesExample grid rows={feedTrades("desktop")} /></div> },
  { id: "feed-trades-phone", title: "Opened (phone)", frame: "phone", height: 844, render: () => <PhoneStage><StageSection><FeedTradesExample open rows={feedTrades("phone")} /></StageSection></PhoneStage> },
];

export default examples;
