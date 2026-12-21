"use client";

import { useState } from "react";
import { evidenceFixture } from "./linked-holders.example-data.ts";
import { LayerControls, WalletTiers } from "./WalletTiers.tsx";
import { DEFAULT_LAYERS } from "./wallet-layers.ts";
import { useWalletTrail } from "./use-wallet-trail.ts";

const links = evidenceFixture({ groups: [[5, 8]] });

export function TierExample() {
  const [layers, change] = useState(DEFAULT_LAYERS);
  const [selected, select] = useState<string>();
  const view = useWalletTrail(links, links.clusters[0]!.members, layers, false, selected);
  return <>
    <LayerControls layers={layers} change={change} />
    <WalletTiers links={links} view={view} selected={selected} select={select} dev={null} amount={() => "12.5 SUI"} />
  </>;
}
