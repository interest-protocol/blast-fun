import { lineDollars, sumDollars } from "@blast/core/web/format.ts";
import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { FEED_POSTS } from "./example-posts.ts";
import { PostsExample } from "./example-posts-live.tsx";
import type { PostRun, PostView } from "./post.ts";
import { TradesWindowExample } from "./TradeRun.example.client.tsx";
import { RunDeed } from "./TradeRun.tsx";
import styles from "./example-posts.module.css";

const RUN = FEED_POSTS[0]!;
const run = RUN.run!;

/** The run told another way, its trades under their own ids so each card opens its own window. */
function runCard(id: string, change: Partial<PostRun>): PostView {
  const told = { ...run, ...change };
  const trades = told.trades.map((trade, index) => ({ ...trade, id: index ? `${id}-${index}` : id }));
  return { ...RUN, id, author: told.people.length > 1 ? RUN.author : told.people[0]!, run: { ...told, trades } };
}

const first = run.people[0]!;
const buys = run.trades.filter(({ who, side }) => who.toneKey === first.toneKey && side === "buy");
const ONE = runCard("t1", { trades: buys, people: [first], bought: `Bought ${sumDollars(buys, lineDollars)}`, sold: null });
const WAITING = runCard("t2", { total: "waiting" });
const FLOOR = runCard("t3", { bought: `${run.bought}+`, sold: `${run.sold}+`, total: "floor" });

// The longest a card's first line gets: the coin's name gives way, never the days.
const LONG: PostView = { ...runCard("t4", {}), ago: "Dec 28 – Jan 2", author: { ...RUN.author, name: "$MANIFESTTHEMOON trades" },
  coin: { ...RUN.coin!, symbol: "MANIFESTTHEMOON", name: "Manifest the Moon, the long one" } };

const cards = [RUN, ONE, WAITING, FLOOR, LONG];

const examples: KitExample[] = [
  // Many traders, one trader, a run the next page may lengthen, one past that page ("at least"), and a long name.
  { id: "trade-run-desktop", title: "Runs of trades: many traders, one, still counting, at least, a long name", frame: "desktop", height: 900,
    render: () => <div className={styles.desk}><PostsExample frame="desktop" more={false} posts={cards} /></div> },
  { id: "trade-run-phone", title: "Runs of trades (phone)", frame: "phone", height: 900,
    render: () => <PhoneStage><StageSection><PostsExample defs={false} frame="phone" more={false} posts={cards} /></StageSection></PhoneStage> },
  { id: "trade-run-deed", title: "A run's line alone", frame: "both", render: () => <RunDeed run={run} symbol={RUN.coin!.symbol} /> },
  { id: "trade-run-window", title: "A run's trades in their window", frame: "both", height: 844, render: () => <TradesWindowExample post={RUN} /> },
];

export default examples;
