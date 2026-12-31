import type { KitExample } from "../../kit/catalog/example.ts";
import { feedTrades } from "./posts/example-feed.tsx";
import styles from "./posts/example-posts.module.css";
import { TradeLine } from "./TradeLine.tsx";

const examples: KitExample[] = [
  { id: "trade-line-feed", title: "A trade among theses", frame: "desktop", height: 360,
    render: () => <div className={styles.card}>{feedTrades("desktop").map(({ trade, buy }) => <TradeLine buy={buy} key={trade.id} trade={trade} variant="feed" />)}</div> },
  { id: "trade-line-side", title: "A trade beside the lists", frame: "desktop", height: 360,
    render: () => <div className={styles.rail}>{feedTrades("desktop").map(({ trade }) => <TradeLine key={trade.id} trade={trade} variant="side" />)}</div> },
];

export default examples;
