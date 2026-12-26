"use client";

import { useState } from "react";
import { useStore } from "zustand";

import { blastModeSwitch } from "#web/components/blast-ui/blocks/home/desktop/blast-mode-switch.ts";
import { ToastLinkButton, type AfterBuyProps } from "#web/components/blast-ui/Toasts.tsx";

import { openThesisWindow } from "./thesis-window.ts";
import { useThesisTurn, useViewerScope } from "./use-theses.ts";

/**
 * "Add thesis" beside the link of the message that confirms a buy, while the viewer who bought may post one. Nobody has
 * to write: only a press on it opens the window, and the message has done its work then. In Blast mode buys follow each
 * other at every click, so nothing is offered there, also not on those messages once the mode is off.
 */
export function AfterBuy({ coin, confirmed, dismiss }: AfterBuyProps) {
  const mayPost = useThesisTurn()?.open === true;
  const viewer = useViewerScope();
  const [buyer] = useState(viewer);
  const blasting = useStore(blastModeSwitch, (mode) => mode.on);
  const [blasted] = useState(blasting);
  if (!confirmed || !mayPost || viewer !== buyer || blasting || blasted) return null;

  function write() {
    // First, so the window gives the focus back to what had it before the message.
    dismiss();
    openThesisWindow(viewer, coin);
  }

  return <ToastLinkButton onClick={write}>Add thesis</ToastLinkButton>;
}
