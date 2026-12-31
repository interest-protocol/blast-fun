"use client";

import { createContext, type ReactNode } from "react";

export type Panel = "theme" | "guide";
export const PaletteName = createContext<string | null>(null);
/** `back` opens the menu it was picked from again; Settings has none. */
export const HomeAppearanceMenu = createContext<((panel: Panel, back?: () => void) => void) | null>(null);

type Display = {
  open: boolean;
  setOpen: (open: boolean) => void;
  focus: boolean;
  top: boolean;
  setFocus: (focus: boolean) => void;
  setTop: (open: boolean) => void;
  /** The desktop's side panel (Live, or Traders to follow on the Theses tab). */
  side: boolean;
  setSide: (open: boolean) => void;
};
export type DisplaySettings = Pick<Display, "open" | "setOpen" | "focus" | "setFocus">;
export const HomeDisplay = createContext<Display | null>(null);

/** The desktop bell shares the shell’s notification stream. */
export const DesktopNotifications = createContext<ReactNode>(null);
