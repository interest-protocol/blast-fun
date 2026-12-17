import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { PositionWell } from "./PositionWell.tsx";
import styles from "./ThesisPost.example.module.css";
import { ThesisList, ThesisPost, ThesisTag } from "./ThesisPost.tsx";

const LONG = "Volume keeps coming back on every dip and the team shipped the staking page on time.\nHolding until the pool doubles.";

const examples: KitExample[] = [
  {
    id: "thesis-feed",
    title: "Holder theses: gain, loss, no figures",
    frame: "both",
    render: () => (
      <ThesisList label="Holder theses">
        <li>
          <ThesisPost avatar={<AvatarBall decorative name="Dizzy" toneKey="dizzy" />} author="Dizzy" time="1d" body={LONG}
            position={{ title: "Holder #3", sub: "1.2% of supply", stats: [{ label: "Position", value: "$1,480" }, { label: "Profit", value: "+42.1%", tone: "up" }] }}
            rockets={12} />
        </li>
        <li>
          <ThesisPost avatar={<AvatarBall decorative name="0x9f2c…e147" toneKey="0x9f2c" />} author={<span className="mono">0x9f2c…e147</span>} time="17d" body="Too early to call it. Waiting for the next unlock."
            position={{ title: "Holder #18", sub: "0.08% of supply", stats: [{ label: "Position", value: "$14.30" }, { label: "Profit", value: "−4.7%", tone: "down" }] }}
            rockets={0} />
        </li>
        <li>
          <ThesisPost avatar={<AvatarBall decorative name="Mika" toneKey="mika" />} author="Mika" time="20d" body="Lock in."
            position={{ title: "Holder #41", stats: [{ label: "Position", value: "$62" }, { label: "Profit", value: null }] }} rockets={null} />
        </li>
      </ThesisList>
    ),
  },
  {
    id: "thesis-launch",
    title: "Launch theses: stance, creator, checked wallet",
    frame: "both",
    render: () => (
      <ThesisList label="Theses">
        <li>
          <ThesisPost avatar={<AvatarBall decorative name="a1" />} author="00000000…00a1" time="3h"
            tags={<><ThesisTag>Creator update</ThesisTag></>} body="Liquidity plan published; migration target unchanged."
            position={{ title: "0x4242…4242", sub: "Disclosed wallet", stats: [{ label: "Holding", value: "Held" }, { label: "Checked", value: "1 Oct ’26" }] }}
            aside="Revised 1 Oct ’26" />
        </li>
        <li>
          <ThesisPost avatar={<AvatarBall decorative name="b2" />} author="00000000…00b2" time="2d"
            tags={<><ThesisTag tone="up">Bullish</ThesisTag><ThesisTag>Creator</ThesisTag></>}
            body="Graduation looks near for Alpha."
            position={{ title: "0xa3a3…a3a3", sub: "Disclosed wallet", stats: [{ label: "Holding", value: "Not held" }, { label: "Checked", value: "1 Oct ’26" }] }} />
        </li>
        <li>
          <ThesisPost avatar={<AvatarBall decorative name="c3" />} author="00000000…00c3" time="5d" tags={<ThesisTag tone="down">Bearish</ThesisTag>}
            body="Supply unlocks next week; I expect selling." />
        </li>
      </ThesisList>
    ),
  },
  {
    id: "thesis-edges",
    title: "Edges: long name, unbroken text, links, three figures, no time",
    frame: "both",
    render: () => (
      <ThesisList label="Theses">
        <li>
          <ThesisPost avatar={<AvatarBall decorative name="Aleksandra" toneKey="aleksandra" />} author="Aleksandra Konstantinopoulou-Whitfield" time="now"
            tags={<><ThesisTag tone="up">Bullish</ThesisTag><ThesisTag>Creator thesis</ThesisTag></>}
            body={"https://example.com/" + "a".repeat(90)}
            extra={<a href="https://example.com/plan">example.com/plan</a>}
            position={{ title: "Holder #1", sub: "12.4% of supply", stats: [{ label: "Position", value: "$1.24M" }, { label: "Profit", value: "823×", tone: "up" }, { label: "Entry", value: "$4.1K" }] }}
            rockets={1} aside="Revised 1 Oct ’26" />
        </li>
        <li>
          <ThesisPost avatar={<AvatarBall decorative name="Quiet" />} author="Quiet" body="No time, no figures." position={null} />
        </li>
      </ThesisList>
    ),
  },
  {
    id: "position-well",
    title: "Wells: a holding, a coin link with a footer, compact figures",
    frame: "both",
    render: () => (
      <div className={styles.wells}>
        <PositionWell position={{ title: "Holder #3", sub: "1.2% of supply", stats: [{ label: "Position", value: "$1,480" }, { label: "Profit", value: "+42.1%", tone: "up" }] }} />
        <PositionWell compact href="#qsui" label="QSUI, market cap $13.6K, +24.1%" foot={<span>Bonding curve 43%</span>}
          position={{ title: "$QSUI", sub: "Quantum Sui", stats: [{ label: "MC", value: "$13.6K" }, { label: "24h", value: "+24.1%", tone: "up" }] }} />
        <PositionWell compact position={{ title: "$WAL", sub: "Walrus", stats: [{ label: "Price", value: "$0.4213" }, { label: "24h", value: null }] }} />
      </div>
    ),
  },
];

export default examples;
