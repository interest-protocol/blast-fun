"use client";

import { ResizeEdge } from "./ResizeEdge.tsx";

const limits = { min: 8, max: 20, start: 12 };
const still = () => {};

/** An edge whose drag changes nothing. */
export function StillEdge(props: Readonly<{ label: string; edge: "start" | "bottom" }>) {
  return <ResizeEdge {...props} size={null} limits={limits} panel={() => null} onDrag={still} onSize={still} />;
}
