"use client";

import type { ComponentPropsWithoutRef } from "react";

import { useRankMotion, type RankAnchor } from "../../use-rank-motion.ts";

type Props = ComponentPropsWithoutRef<"div"> & Readonly<{ order: string; group: string; anchor?: RankAnchor }>;

/** A ranked group of keyed rows. The wrappers keep position animation separate from row feedback. */
export function RankMotion({ order, group, anchor, ...props }: Props) {
  const list = useRankMotion<HTMLDivElement>(group, { order, anchor });
  return <div {...props} ref={list} />;
}
