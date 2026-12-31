"use client";

import { useState, type ReactNode } from "react";

import { CoinFollowIcon } from "../coin/CoinMetadataRow.tsx";
import { RowFollows, type RowFollowProps } from "./RowFollow.tsx";

function ExampleFollow({ coin, className }: RowFollowProps) {
  const [following, setFollowing] = useState(false);
  return <CoinFollowIcon row className={className} symbol={coin.symbol} following={following} onToggle={() => setFollowing(!following)} />;
}

const follow = (props: RowFollowProps) => <ExampleFollow {...props} />;

/** Rows drawn with their follow button, as Home draws them. */
export function ExampleFollows({ children }: Readonly<{ children: ReactNode }>) {
  return <RowFollows value={follow}>{children}</RowFollows>;
}
