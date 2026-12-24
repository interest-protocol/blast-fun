"use client";

import { PostsPanel, type PostsPanelProps } from "#web/components/blast-ui/blocks/home/posts/PostsPanel.tsx";

import { useHomePosts, type HomePostsInput } from "./use-home-posts.ts";

export type HomePostsProps = HomePostsInput & Readonly<Pick<PostsPanelProps, "frame" | "view">>;

/** The For You feed as the board's post cards, live. */
export function PostsFeed({ frame, view, ...input }: HomePostsProps) {
  return <PostsPanel {...useHomePosts(input)} frame={frame} view={view} />;
}
