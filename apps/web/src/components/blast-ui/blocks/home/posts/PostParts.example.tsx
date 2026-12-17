import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { FEED_POSTS } from "./example-posts.ts";
import { PartsCard } from "./PostParts.example.client.tsx";
import { CoinWell, Curve } from "./PostParts.tsx";
import styles from "./example-posts.module.css";

const coins = FEED_POSTS.flatMap((post) => post.coin ? [post.coin] : []);
const LONG = { ...coins[0]!, symbol: "MANIFESTMOON", name: "Manifest the Moon, the long one", change: { text: "+1,204.5%", dir: "up" as const } };

const wells = (frame: "desktop" | "phone") => [...coins, LONG].map((coin) => <CoinWell coin={coin} frame={frame} key={coin.symbol} />);

const examples: KitExample[] = [
  // The figures sit in fixed columns: a missing change, a price in place of a market cap and a curve keep them aligned.
  { id: "post-coin-wells-desktop", title: "Coin wells: market cap, price, missing change, curve", frame: "desktop", height: 560,
    render: () => <div className={styles.wells}>{wells("desktop")}</div> },
  { id: "post-coin-wells-phone", title: "Coin wells (phone)", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><div className={styles.phoneWells}>{wells("phone")}</div></StageSection></PhoneStage> },
  { id: "post-curve", title: "Curve: filling, nearly full", frame: "both",
    render: () => <div className={styles.wells}><Curve percent={43} /><Curve percent={96} /></div> },
  { id: "post-parts-desktop", title: "Headline and words, well, buys against sells, actions (desktop)", frame: "desktop", height: 320,
    render: () => <div className={styles.card}><PartsCard frame="desktop" post={FEED_POSTS[1]!} /></div> },
  { id: "post-parts-phone", title: "Headline and words, well, buys against sells, actions (phone)", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><div className={styles.phoneWells}><PartsCard frame="phone" post={FEED_POSTS[0]!} /></div></StageSection></PhoneStage> },
];

export default examples;
