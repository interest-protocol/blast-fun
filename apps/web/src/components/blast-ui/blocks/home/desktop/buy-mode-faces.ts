"use client";

import { createContext } from "react";

import type { BuyModeFaceHandle } from "./buy-mode.ts";

/** Adds a coin's face to the press controller. */
export type BuyModeRegister = (element: Element, face: BuyModeFaceHandle) => () => void;

/** Where the coins below register while Buy mode is on; null while it is off. */
export const BuyModeFaces = createContext<BuyModeRegister | null>(null);
