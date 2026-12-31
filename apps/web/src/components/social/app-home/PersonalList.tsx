"use client";

import { useState } from "react";

import { HomeEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { useWatchStar } from "../watchlist/Watchlist";
import { FollowingEmpty, FollowingFailed } from "./FollowingEmpty";
import styles from "./PersonalList.module.css";
import type { PersonalEmpty } from "./use-personal-rows";

const EMPTY_TITLE = {
  wallet: "No positions in this wallet",
  unlisted: "Your coins have no market here",
  shared: "No shared positions",
} as const;

/** The coins you hold that no market here lists. */
export function UnlistedCoins({ count }: Readonly<{ count: number }>) {
  return count > 0 ? <p className="k-row-sub">{count === 1 ? "1 coin unavailable" : `${count} coins unavailable`}</p> : null;
}

/** Why none of your own coins are listed, with the press that gets some. `onAll`: back to every coin. */
export function PersonalListEmpty({ missing, onAll, why }: Readonly<{
  missing: readonly string[];
  onAll: () => void;
  why: PersonalEmpty;
}>) {
  if (missing.length) return null;
  if (why === "none" || why === "quiet") return <FollowingEmpty onAll={onAll} why={why} />;
  return <HomeEmpty title={EMPTY_TITLE[why]}
    action={<KitButton onClick={onAll} size="lg" variant="primary">All coins</KitButton>} />;
}

/** A personal list that did not load, with Following's code when it has one. */
export function PersonalListFailed({ name, error }: Readonly<{ name: string; error: string | null }>) {
  return error || name === "Following" ? <FollowingFailed error={error} /> : <>{name} did not load</>;
}

/** A temporarily missing coin stays saved until its owner chooses to remove it. */
function UnavailableCoin({ id }: Readonly<{ id: string }>) {
  const follow = useWatchStar({ presale_id: id, name: "this coin" }, true);
  return <li className={styles.unavailable}>
    <span title={id}>{id.slice(0, 7)}…{id.slice(-6)}</span>
    <KitButton size="lg" onClick={follow.toggle} disabled={follow.waiting || !follow.on} status={follow.pending ? "busy" : "idle"}>
      {follow.retry ? "Try again" : "Unfollow coin"}
    </KitButton>
  </li>;
}

/** What a personal list leaves out: the part that did not load, and the coins you follow or hold that the market cannot name now. */
export function PersonalListNotice({ missing, gap, unlisted = 0 }: Readonly<{ missing: readonly string[]; gap: string | null; unlisted?: number }>) {
  const [open, setOpen] = useState(false);
  return <>
    {gap && <p role="status" className="k-row-sub">{gap}</p>}
    {missing.length > 0 && <details className={styles.missing} onToggle={event => setOpen(event.currentTarget.open)}>
      <DisclosureSummary inline>{missing.length === 1 ? "1 coin unavailable" : `${missing.length} coins unavailable`}</DisclosureSummary>
      {open && <ul>{missing.map(id => <UnavailableCoin key={id} id={id} />)}</ul>}
    </details>}
    <UnlistedCoins count={unlisted} />
  </>;
}
