"use client";

import { Tile } from "../../../kit/Tile.tsx";
import { PostArt } from "./PostArt.tsx";

export type PostFrame = "desktop" | "phone";

/** Each frame's coin art in a thesis's well: the desktop's rounded square, the phone's tile. */
export function WellMark({ coin, frame }: Readonly<{ coin: Readonly<{ symbol: string; logo: string | null; toneKey: string }>; frame: PostFrame }>) {
  return frame === "desktop"
    ? <PostArt logo={coin.logo} small symbol={coin.symbol} toneKey={coin.toneKey} />
    : <Tile decorative size="sm" src={coin.logo} symbol={coin.symbol} toneKey={coin.toneKey} />;
}
