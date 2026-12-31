"use client";

import { HeldNews } from "./HeldNews.tsx";

const show = () => {};

/** Catalog only: the pill with a press that does nothing. */
export function HeldNewsExample({ waiting }: Readonly<{ waiting: number[] }>) {
  return <HeldNews news={{ waiting, show }} />;
}
