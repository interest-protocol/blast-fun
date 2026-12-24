"use client";

import { Seg, type SegItem, type SegProps } from "#web/components/blast-ui/kit/Seg.tsx";

import type { ThesisOrder } from "../app-home-model.ts";
import type { HomeController } from "../use-home-controller.ts";
import styles from "./HomePosts.module.css";

const ORDERS: readonly SegItem<ThesisOrder>[] = [
  { value: "top", label: "Top" },
  { value: "new", label: "New" },
  { value: "following", label: "Following" },
];

/** Which theses Home lists: the best, the newest, or the ones by people you follow. */
export function ThesisOrderSwitch({ home, touch, className = styles.order }: Readonly<{ home: HomeController }> & Pick<SegProps<ThesisOrder>, "touch" | "className">) {
  return <Seg aria-label="Theses" className={className} fit items={ORDERS} onValueChange={home.setTheses} touch={touch} value={home.theses} />;
}
