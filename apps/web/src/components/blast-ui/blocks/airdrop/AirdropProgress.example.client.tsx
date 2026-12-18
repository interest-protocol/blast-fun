"use client";

import type { ComponentProps } from "react";

import { AirdropProgress } from "./AirdropProgress.tsx";

const explorer = (digest: string) => `https://suivision.xyz/txblock/${digest}`;

/** Airdrop progress with its explorer links; the link builder is a function, so it lives on the client. */
export function AirdropProgressExample(props: Omit<ComponentProps<typeof AirdropProgress>, "explorerUrl">) {
  return <AirdropProgress {...props} explorerUrl={explorer} />;
}
