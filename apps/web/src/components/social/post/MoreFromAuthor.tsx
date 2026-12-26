"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import { personName } from "@blast/core/web/format.ts";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";

import { ThesisList } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { feedItems, feedQuery } from "../feed-query";
import { ProfileActivity } from "./own-profile-activity";
import { PostCard } from "./PostCard";
import styles from "./PostPage.module.css";

const SHOWN = 5;

/** The author's latest other posts, under theirs. An extra: with none, or none that could be read, there is no section. */
export function MoreFromAuthor({ item, nowMs }: Readonly<{ item: FeedItem; nowMs: number }>) {
  const author = item.actor?.type === "account" ? item.actor : null;
  const read = useInfiniteQuery({ ...feedQuery(socialProfileItemsPath(author?.callsign ?? ""), null), enabled: author !== null }, useAppQueryClient());
  const more = feedItems(read.data).filter(({ entry_id }) => entry_id !== item.entry_id).slice(0, SHOWN);
  if (!author || !more.length) return null;
  const title = `More from ${personName(author)}`;
  return <section className={styles.more}>
    <h2>{title}</h2>
    {/* The heading names the author, so each row leads with its coin, as on their profile. */}
    <ProfileActivity value={{ callsign: author.callsign, own: false }}>
      <ThesisList label={title}>{more.map(each => <li key={each.entry_id}><PostCard item={each} nowMs={nowMs} /></li>)}</ThesisList>
    </ProfileActivity>
  </section>;
}
