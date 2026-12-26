"use client";

import { createContext } from "react";

/** Request-verified or live profile photo. The preview never enables account actions. */
export const HeaderProfilePreview = createContext<string | null>(null);

/**
 * The reader's own callsign as the server read it for this page. While the browser restores the session, it says
 * whose layout to hold a place for. It never opens an account action or a private read.
 */
export const ViewerCallsignPreview = createContext<string | null>(null);

/** Display only. The order and signer paths never read this context. */
export const HeaderWalletPreview = createContext<Readonly<{
  address: string;
  sui?: string;
  positions?: readonly string[];
}> | undefined>(undefined);
