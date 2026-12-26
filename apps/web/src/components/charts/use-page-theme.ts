"use client";

import { useSyncExternalStore } from "react";

import { blastUiRoot } from "../ui-libraries/browser-prefs.ts";

const NAMES = ["data-theme", "data-applied-palette"];

function watch(changed: () => void) {
  const root = blastUiRoot();
  if (!root) return () => {};
  const observer = new MutationObserver(changed);
  observer.observe(root, { attributeFilter: NAMES });
  return () => observer.disconnect();
}

const named = () => NAMES.map((name) => blastUiRoot()?.getAttribute(name)).join(" ");

/** The theme on the page root, by name. A canvas keeps the colours it was drawn in, so a chart draws again when this changes. */
export const usePageTheme = () => useSyncExternalStore(watch, named, () => "");
