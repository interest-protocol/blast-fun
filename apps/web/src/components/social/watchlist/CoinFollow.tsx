"use client";

import { isTestQuoteType } from "#web/lib/test-launches.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { StarIcon } from "#web/components/presale-pages/PresaleIcons.tsx";

import { useWatchStar } from "./Watchlist";
import styles from "./CoinFollow.module.css";

export function CoinFollow({ coinKey, name, quoteType }: Readonly<{ coinKey: string; name: string; quoteType: string | null }>) {
  // A direct link still opens a test launch. A previous save can be removed, never re-added.
  const removeOnly = !quoteType || isTestQuoteType(quoteType);
  const follow = useWatchStar({ presale_id: coinKey, name }, removeOnly);
  if (removeOnly && !follow.on && !follow.pending) return null;
  const action = follow.on || removeOnly ? "Unfollow coin" : "Follow coin";
  const label = follow.retry ? "Retry My coins" : action;
  const icon = follow.retry ? <AlertCircleIcon className="k-ico" /> : <StarIcon className="k-ico" />;
  return <KitButton
    aria-label={label} aria-pressed={follow.on} aria-disabled={follow.waiting || follow.pending || undefined}
    status={follow.pending || follow.waiting ? "busy" : "idle"}
    className={styles.follow} data-blast-star={follow.retry ? undefined : ""} data-retry={follow.retry || undefined}
    icon={icon} onClick={follow.toggle} size="lg" title={label}
  ><span className={styles.label}>{follow.retry ? "Retry" : follow.on ? "Following" : action}</span></KitButton>;
}
