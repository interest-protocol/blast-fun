"use client";

import { useState } from "react";
import { CoinFollow } from "./CoinMetadataRow.tsx";

export function FollowExample() {
  const [following, setFollowing] = useState(false);
  return <CoinFollow following={following} label="Follow @nova" onToggle={() => setFollowing(!following)} />;
}
