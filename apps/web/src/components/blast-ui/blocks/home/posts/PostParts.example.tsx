import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { FEED_POSTS } from "./example-posts.ts";
import { PostCardsExample } from "./example-posts-live.tsx";
import { CoinWell, Curve, WellMark } from "./PostParts.tsx";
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
  { id: "post-well-mark", title: "Coin art of a well: desktop, phone", frame: "both",
    render: () => <div className={styles.wells}><WellMark coin={coins[0]!} frame="desktop" /><WellMark coin={coins[0]!} frame="phone" /></div> },
  { id: "post-curve", title: "Curve: filling, nearly full", frame: "both",
    render: () => <div className={styles.wells}><Curve percent={43} /><Curve percent={96} /></div> },
  { id: "post-parts-desktop", title: "Headline and words, well, actions (desktop)", frame: "desktop", height: 320,
    render: () => <div className={styles.card}><PostCardsExample frame="desktop" posts={FEED_POSTS.slice(1, 2)} /></div> },
  { id: "post-parts-phone", title: "Headline and words, well, actions (phone)", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><PostCardsExample frame="phone" posts={FEED_POSTS.slice(1, 2)} /></StageSection></PhoneStage> },
];

export default examples;
