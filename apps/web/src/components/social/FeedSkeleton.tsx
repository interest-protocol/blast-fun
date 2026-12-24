import clsx from "clsx";

import { SkeletonText as Text } from "#web/components/blast-ui/Skeleton.tsx";
import styles from "#web/components/blast-ui/RouteLoading.module.css";
import { ThesisPost } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";

import thesis from "#web/components/blast-ui/blocks/coin/ThesisPost.module.css";
import fadeCard from "#web/components/blast-ui/FadeCard.module.css";
import post from "./post/PostCard.module.css";

export function PostSkeleton({ presale = false, label = "Loading thesis" }: Readonly<{
  presale?: boolean;
  /** Null inside a region that already names the read ("Loading more theses"). */
  label?: string | null;
}>) {
  // The thesis row itself (`ThesisPost`) with text-shaped placeholders, so nothing moves when it loads.
  return (
    <div
      aria-busy={label ? true : undefined}
      aria-label={label ?? undefined}
      className={post.thesis}
      role={label ? "status" : undefined}
    >
      <div aria-hidden="true" className={post.skeleton}>
        <ThesisPost
          avatar={<span className={clsx(post.lead, styles.shape)} />}
          author={<Text>Name</Text>}
          time={<Text>time</Text>}
          action={{ text: <Text>{presale ? "Presale update" : "Bought amount"}</Text> }}
          extra={<p className={post.sub}><Text>{presale ? "The latest from this presale." : "Thesis content"}</Text></p>}
          lead={<Text>Reactions</Text>}
          buy={<span className={styles.shape}>View presale</span>}
        />
      </div>
    </div>
  );
}

export function FeedSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading theses"
      className={clsx(thesis.list, fadeCard.surface)}
      role="status"
    >
      {[0, 1, 2].map((key) => (
        <PostSkeleton key={key} presale />
      ))}
    </div>
  );
}
