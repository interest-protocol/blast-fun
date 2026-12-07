"use client";

import type { ComponentPropsWithoutRef } from "react";

import { useRankMotion } from "../../use-rank-motion.ts";

type Props = ComponentPropsWithoutRef<"div"> & Readonly<{ order: string; group: string; paused: boolean }>;

/** A ranked group of keyed rows. The wrappers keep position animation separate from row feedback. */
export function RankMotion({ order, group, paused, ...props }: Props) {
  const list = useRankMotion<HTMLDivElement>(group, { order, paused });
  return <div {...props} data-rank-held={paused || undefined} ref={list} />;
}
