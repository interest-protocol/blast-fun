import { ThesisList } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { KitReloadLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";

import { PostHeader } from "./PostHeader";

import type { SocialItemResponse } from "@blast/core/web/contracts/item-routes.ts";

import { MoreFromAuthor } from "./MoreFromAuthor";
import { PostCard } from "./PostCard";
import styles from "./PostPage.module.css";

/**
 * A post's permalink page: a back bar to Home and "Post", then the one card,
 * live like a card in the feed (rocket, Follow, More), and what else its author did. `loaded` is null when
 * the server could not read it: the page says so and offers to try again.
 */
export function PostPage({ loaded, postId }: Readonly<{ postId: string; loaded: Readonly<{ post: SocialItemResponse; nowMs: number }> | null }>) {
  return (
    <div className={styles.page}>
      <PostHeader />
      {loaded ? (
        <>
          <ThesisList label="Post"><li><PostCard item={loaded.post.item} nowMs={loaded.nowMs} variant="detail" /></li></ThesisList>
          <MoreFromAuthor item={loaded.post.item} nowMs={loaded.nowMs} />
        </>
      ) : (
        <EmptyState action={<KitReloadLink href={`/p/${postId}`}>Try again</KitReloadLink>} framed role="alert" title="This post couldn’t load" />
      )}
    </div>
  );
}
