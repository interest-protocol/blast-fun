"use client";

import { createContext } from "react";

/** Prevent a temporary public render from recording a guest visit. */
export const WalletPreview = createContext(false);
