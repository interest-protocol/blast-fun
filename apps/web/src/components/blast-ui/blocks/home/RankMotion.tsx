"use client";

import type { ComponentPropsWithoutRef, ElementType } from "react";

import { useRankMotion, type RankAnchor } from "../../use-rank-motion.ts";

type Props = ComponentPropsWithoutRef<"div"> & Readonly<{
  order: string; group: string; anchor?: RankAnchor;
  /** `ul` for a list whose rows are `li`. */
  as?: "div" | "ul";
}>;

/** A ranked group of keyed rows. The wrappers keep position animation separate from row feedback. */
export function RankMotion({ order, group, anchor, as = "div", ...props }: Props) {
  const Tag = as as ElementType;
  const list = useRankMotion<HTMLElement>(group, { order, anchor });
  return <Tag {...props} ref={list} />;
}
