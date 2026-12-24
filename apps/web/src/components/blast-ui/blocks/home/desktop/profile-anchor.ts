import { createContext, type RefObject } from "react";

/** Position Quick Buy Settings and return focus to the account trigger after the menu closes. */
export const ProfileAnchor = createContext<RefObject<HTMLButtonElement | null> | undefined>(undefined);
