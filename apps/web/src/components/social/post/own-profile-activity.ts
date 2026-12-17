"use client";

import { createContext } from "react";

export const OwnProfileActivity = createContext(false);

/** The callsign whose profile feed the cards sit on, so a card skips linking to the page it is on. */
export const ProfileFeedCallsign = createContext<string | null>(null);
