/* Sample theses for the examples. The people, the words and the numbers are invented. */
import type { ComponentProps } from "react";

import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import type { PostedThesis, PostedThesisView } from "./PostedThesis.tsx";

type Sample = Readonly<{ author: string; verified?: boolean; thesis: PostedThesisView }>;

const SAMPLES: readonly Sample[] = [
  { author: "Mika", verified: true, thesis: { id: "win", symbol: "MOON", text: "Fees keep climbing while the price goes nowhere. That gap closes.", ago: "3d", hold: { text: "still holds", tone: "up" }, bag: { value: "$41.2K", profit: { usd: "+$18.1K", share: "+78%", tone: "up" } }, result: { text: "3.4×", tone: "up" }, from: "$84K", to: "$286K" } },
  { author: "Dizzy", thesis: { id: "loss", symbol: "AUG", text: "Great team, quiet month.", ago: "9h", hold: { text: "sold at +20.0%, 2h later", tone: "sold" }, bag: { value: null, profit: { usd: "−$31.40", share: "−12%", tone: "down" } }, result: { text: "−62.1%", tone: "down" }, from: "$148K", to: "$56K" } },
  { author: "Aleksandra Konstantinopoulou-Whitfield", verified: true, thesis: { id: "long", symbol: "SUPERCALIFRAGILISTIC", text: "Volume comes back on every dip and the team shipped staking on time. ".repeat(4).slice(0, 280), ago: "26h", hold: { text: "added 9,999%", tone: "up" }, bag: { value: "$1.4M", profit: { usd: "+$1.4M", share: "1,234×", tone: "up" } }, result: { text: "1,234×", tone: "up" }, from: "$1.2K", to: "$1.4M" } },
  { author: "Reserved", thesis: { id: "unknown", symbol: "PICO", text: "Early.", ago: "now", hold: null, result: null, from: null, to: null } },
];

/** A card's props each: a win, a loss, long words, nothing known. `home` names the coin, as a list over every coin does. */
export const thesisSamples = (home: boolean): ComponentProps<typeof PostedThesis>[] => SAMPLES.map(({ author, verified, thesis }) => ({
  thesis, author, verified, avatar: <AvatarBall decorative name={author} toneKey={author} />,
  coin: home ? { href: `#${thesis.symbol}`, mark: <CoinMark coin={{ key: thesis.symbol, symbol: thesis.symbol, iconUrl: null }} size={28} /> } : undefined,
}));
