"use client";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { StarIcon } from "#web/components/presale-pages/PresaleIcons.tsx";

import { useWatchStar } from "./Watchlist";
import styles from "./CoinFollow.module.css";

export function CoinFollow({ coinKey, name }: Readonly<{ coinKey: string; name: string }>) {
  const follow = useWatchStar({ presale_id: coinKey, name });
  const label = follow.retry ? "Retry My coins" : follow.on ? "Unfollow coin" : "Follow coin";
  const icon = follow.retry ? <AlertCircleIcon className="k-ico" /> : <StarIcon className="k-ico" />;
  return <KitButton
    aria-label={label} aria-pressed={follow.on} aria-disabled={follow.waiting || follow.pending || undefined}
    status={follow.pending || follow.waiting ? "busy" : "idle"}
    className={styles.follow} data-blast-star={follow.retry ? undefined : ""} data-retry={follow.retry || undefined}
    icon={icon} onClick={follow.toggle} size="lg" title={label}
  ><span className={styles.label}>{follow.retry ? "Retry" : follow.on ? "Following" : "Follow coin"}</span></KitButton>;
}
