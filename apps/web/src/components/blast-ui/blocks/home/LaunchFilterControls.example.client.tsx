"use client";

import { useState } from "react";
import { LaunchFilterControls } from "./LaunchFilterControls.tsx";

export function LaunchFiltersExample({ held = false, followed = false }) {
  const [positions, setPositions] = useState(held);
  const [following, setFollowing] = useState(followed);
  return <LaunchFilterControls held={positions} followed={following}
    onHeld={() => setPositions(!positions)} onFollowed={() => setFollowing(!following)} />;
}
