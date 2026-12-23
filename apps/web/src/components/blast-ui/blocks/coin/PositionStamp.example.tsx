import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { PositionStamp, type StampFigures, type StampLive } from "./PositionStamp.tsx";
import { ThesisList, ThesisPost } from "./ThesisPost.tsx";

const FACTS = [{ label: "Held", value: "12.4M MANIFEST" }, { label: "Price", value: "$0.0₃347" }, { label: "As of", value: "18 Dec ’26 · 14:05:12" }];

const OWN = "Position on your thesis";

const ROWS: readonly Readonly<{ name: string; verified?: boolean; time: string; text: string; figures: StampFigures; live: StampLive | null; facts?: typeof FACTS }>[] = [
  { name: "mika", verified: true, time: "2h", text: "Fees keep climbing while the price goes nowhere.", figures: { share: "1.2%", value: "$4.3K" }, live: { text: "Still holds", tone: "up" } },
  { name: "Aleksandra Konstantinopoulou", verified: true, time: "5h", text: "Added on the dip.", figures: { share: "12%", value: "$458" }, live: { text: "Added 9,999% since", tone: "up" } },
  { name: "dizzy", time: "1d", text: "Great team, quiet month.", figures: { share: "0.08%", value: null }, live: { text: "Sold 40% since", tone: "down" } },
  { name: "dust", time: "2d", text: "Watching this one.", figures: { share: "<0.01%", value: "$0.36", muted: true }, live: { text: "Wallets changed" } },
  { name: "quiet", time: "9d", text: "Too early to call.", figures: { share: "2.4%", value: "$12.4K" }, live: null },
  { name: "returner", time: "17d", text: "I sold too soon last time.", figures: { words: "No position" }, live: { text: "Traded before" } },
  { name: "reserved", verified: true, time: "20d", text: "Not sharing my size on this one.", figures: { words: "Position private" }, live: null, facts: [] },
];

const examples: KitExample[] = [
  {
    id: "position-stamp",
    title: "Theses stamped with their position: long name, no price, dust, no live line, no position, private",
    frame: "both",
    render: () => (
      <ThesisList label="Theses">
        {ROWS.map(({ name, verified, time, text, figures, live, facts = FACTS }) => (
          <li key={name}>
            <ThesisPost avatar={<AvatarBall decorative name={name} toneKey={name} />} author={name} verified={verified} time={time} body={text}
              stamp={<PositionStamp figures={figures} live={live} facts={facts} />} />
          </li>
        ))}
      </ThesisList>
    ),
  },
  {
    // The thesis box, where the figures once ran inside a sentence; the id stays with the state.
    id: "position-figures-inline",
    title: "The writer's own position in the thesis box: dust in full ink, hidden amounts, private",
    frame: "both",
    render: () => (
      <>
        <PositionStamp label={OWN} figures={{ share: "<0.01%", value: "$1", muted: false }} live={{ text: "Holds now", tone: "up" }} facts={FACTS} />
        <PositionStamp label={OWN} figures={{ share: null, value: "••••" }} live={{ text: "Holds now", tone: "up" }} facts={[]} />
        <PositionStamp label={OWN} figures={{ words: "Position private" }} live={{ text: "Shows you hold or traded" }} facts={[]} />
      </>
    ),
  },
];

export default examples;
