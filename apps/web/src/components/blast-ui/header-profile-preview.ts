"use client";

import { createContext } from "react";

/** Request-verified or live profile photo. The preview never enables account actions. */
export const HeaderProfilePreview = createContext<string | null>(null);
