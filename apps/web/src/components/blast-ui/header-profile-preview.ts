"use client";

import { createContext } from "react";

/** Request-verified or live profile photo. The preview never enables account actions. */
export const HeaderProfilePreview = createContext<string | null>(null);

/** Display only. The order and signer paths never read this context. */
export const HeaderWalletPreview = createContext<Readonly<{
  address: string;
  sui?: string;
  positions?: readonly string[];
}> | undefined>(undefined);
