"use client";

import { Chip } from "#web/components/blast-ui/kit/Chip.tsx";
import { Seg, type SegItem, type SegProps } from "#web/components/blast-ui/kit/Seg.tsx";
import controls from "#web/components/blast-ui/kit/Toolbar.module.css";

import type { ThesisOrder } from "../app-home-model.ts";
import type { HomeController } from "../use-home-controller.ts";

const ORDERS: readonly SegItem<ThesisOrder>[] = [
  { value: "top", label: "Top" },
  { value: "new", label: "New" },
  { value: "following", label: "Following" },
];

/** Which theses Home lists: the best, the newest, or the ones by people you follow. */
export function ThesisOrderSwitch({ home, touch, className }: Readonly<{ home: HomeController }> & Pick<SegProps<ThesisOrder>, "touch" | "className">) {
  return <Seg aria-label="Theses" className={className} fit items={ORDERS} onValueChange={home.setTheses} touch={touch} value={home.theses} />;
}

/** Leaves the trades out of the feed, and brings them back. */
export function ThesesOnly({ home }: Readonly<{ home: HomeController }>) {
  return <Chip className={controls.filter} onClick={home.toggleThesesOnly} pressed={home.thesesOnly}>Theses only</Chip>;
}
