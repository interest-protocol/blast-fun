"use client";

import { isTestQuoteType } from "#web/lib/test-launches.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { StarIcon } from "#web/components/presale-pages/PresaleIcons.tsx";

import { useWatchStar } from "./Watchlist";
import styles from "./CoinFollow.module.css";

function followLabel(retry: boolean, on: boolean, removeOnly: boolean) {
  if (retry) return { label: "Retry My coins", text: "Retry" };
  if (on) return { label: "Unfollow coin", text: "Following" };
  const action = removeOnly ? "Unfollow coin" : "Follow coin";
  return { label: action, text: action };
}

export function CoinFollow({ coinKey, name, quoteType }: Readonly<{ coinKey: string; name: string; quoteType: string | null }>) {
  // A direct link still opens a test launch. A previous save can be removed, never re-added.
  const removeOnly = !quoteType || isTestQuoteType(quoteType);
  const follow = useWatchStar({ presale_id: coinKey, name }, removeOnly);
  if (removeOnly && !follow.on && !follow.pending) return null;
  const { label, text } = followLabel(follow.retry, follow.on, removeOnly);
  const busy = follow.pending || follow.waiting;
  const icon = follow.retry ? <AlertCircleIcon className="k-ico" /> : <StarIcon className="k-ico" />;
  return <KitButton
    aria-label={label} aria-pressed={follow.on} status={busy ? "busy" : "idle"}
    className={styles.follow} data-blast-star={follow.retry ? undefined : ""} data-retry={follow.retry || undefined}
    icon={icon} onClick={follow.toggle} size="lg" title={label}
  ><span className={styles.label}>{text}</span></KitButton>;
}
