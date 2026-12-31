"use client";

import { WriteThesis } from "./WriteThesis.tsx";
import type { PostFrame } from "./PostParts.tsx";

const noop = () => undefined;
const FACE = { name: "mooncat", src: null, toneKey: "mooncat" };

/** Catalog only: the writing line with a button that goes nowhere. */
export function WriteThesisExample({ frame, grid, opensAt = null, visitor = false }: Readonly<{ frame: PostFrame; grid?: boolean; opensAt?: string | null; visitor?: boolean }>) {
  return <WriteThesis face={visitor ? null : FACE} frame={frame} grid={grid} onWrite={noop} opensAt={opensAt} />;
}
