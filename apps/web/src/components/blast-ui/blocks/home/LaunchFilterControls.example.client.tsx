"use client";

import { useState } from "react";
import { LaunchFilterControls } from "./LaunchFilterControls.tsx";

export function LaunchFiltersExample({ held = false, followed = false, worth }: Readonly<{ held?: boolean; followed?: boolean; worth?: string | null }>) {
  const [positions, setPositions] = useState(held);
  const [following, setFollowing] = useState(followed);
  return <LaunchFilterControls held={positions} followed={following} worth={worth}
    onHeld={() => setPositions(!positions)} onFollowed={() => setFollowing(!following)} />;
}
