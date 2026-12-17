import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { FEED_SIGNALS } from "./example-posts.ts";
import { SignalsExample } from "./example-posts-live.tsx";
import styles from "./example-posts.module.css";

const QUIET = { ...FEED_SIGNALS[0]!, id: "s3", reason: "New launch", time: "Launched 3m", buyers: 1, sellers: 0, volume: { text: null, label: "" }, holders: null, quickBuy: null };

const examples: KitExample[] = [
  // A signal reads like a post: why and when, the coin well, buyers against sellers, share and buy.
  { id: "curve-signal-desktop", title: "Signals: buyers, sellers (desktop)", frame: "desktop", height: 420,
    render: () => <div className={styles.card}><SignalsExample frame="desktop" signals={FEED_SIGNALS} /></div> },
  { id: "curve-signal-desktop-details", title: "Details open: the day's volume, net and holders", frame: "desktop", height: 480,
    render: () => <div className={styles.card}><SignalsExample detailsOpen frame="desktop" signals={FEED_SIGNALS} /></div> },
  { id: "curve-signal-phone", title: "Signals (phone)", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><SignalsExample frame="phone" signals={FEED_SIGNALS} /></StageSection></PhoneStage> },
  { id: "curve-signal-phone-quiet", title: "No volume or holders yet, no buy: no Details", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><SignalsExample frame="phone" signals={[QUIET]} /></StageSection></PhoneStage> },
];

export default examples;
