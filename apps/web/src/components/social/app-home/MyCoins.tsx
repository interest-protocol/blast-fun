"use client";

import { useState } from "react";

import { HomeEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { Chip } from "#web/components/blast-ui/kit/Chip.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import controls from "#web/components/blast-ui/kit/Toolbar.module.css";
import { StarIcon } from "#web/components/presale-pages/PresaleIcons.tsx";

import { useWatchStar } from "../watchlist/Watchlist";
import { FollowingEmpty } from "./FollowingEmpty";
import styles from "./MyCoins.module.css";

export function MyCoinsChip({ on, onPress, signedOut }: Readonly<{ on: boolean; onPress: () => void; signedOut: boolean }>) {
  return <Chip className={controls.filter} aria-label={signedOut ? "My coins, sign in first" : "My coins"}
    onClick={onPress} pressed={!signedOut && on}><StarIcon />My coins</Chip>;
}

export function PersonalListEmpty({ mine, missing, onAll, why }: Readonly<{
  mine: boolean;
  missing: readonly string[];
  onAll: () => void;
  why: "none" | "quiet";
}>) {
  if (!mine) return <FollowingEmpty onAll={onAll} why={why} />;
  if (missing.length) return null;
  return <HomeEmpty title="No coins followed yet"
    action={<KitButton onClick={onAll} size="lg" variant="primary">Browse coins</KitButton>} />;
}

/** A temporarily missing coin stays saved until its owner chooses to remove it. */
function UnavailableCoin({ id }: Readonly<{ id: string }>) {
  const follow = useWatchStar({ presale_id: id, name: "this coin" }, true);
  return <li className={styles.unavailable}>
    <span title={id}>{id.slice(0, 7)}…{id.slice(-6)}</span>
    <KitButton size="lg" onClick={follow.toggle} disabled={follow.waiting || !follow.on} status={follow.pending ? "busy" : "idle"}>
      {follow.retry ? "Retry My coins" : "Unfollow coin"}
    </KitButton>
  </li>;
}

export function MyCoinsNotice({ missing, partial }: Readonly<{ missing: readonly string[]; partial: boolean }>) {
  const [open, setOpen] = useState(false);
  return <>
    {partial && <p role="status" className="k-row-sub">Some of your coins couldn’t refresh.</p>}
    {missing.length > 0 && <details className={styles.missing} onToggle={event => setOpen(event.currentTarget.open)}>
      <DisclosureSummary inline>{missing.length === 1 ? "1 coin unavailable" : `${missing.length} coins unavailable`}</DisclosureSummary>
      {open && <ul>{missing.map(id => <UnavailableCoin key={id} id={id} />)}</ul>}
    </details>}
  </>;
}
