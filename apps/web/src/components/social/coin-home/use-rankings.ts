"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore, type HTMLAttributes } from "react";

import type { HomeListCoin } from "./use-home-rank";

import { anchorListReorder } from "#web/components/blast-ui/list-restoration.ts";
import { homeCoinKey } from "./home-model";
import { incomingCoinCount, useLiveCoins } from "./use-live-coins";

const PHONE_QUERY = "(max-width: 760px)";

function subscribeToPhone(onChange: () => void): () => void {
  const media = window.matchMedia?.(PHONE_QUERY);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

const onPhone = () => window.matchMedia?.(PHONE_QUERY).matches ?? false;
const desktopOnServer = () => false;

type ListInteraction = Readonly<{ pointer: boolean; touch: boolean; focus: "keyboard" | "pointer" | null }>;
const noInteraction: ListInteraction = { pointer: false, touch: false, focus: null };

/** Rankings stay live. Hold positions temporarily while a user is interacting with a row. */
export function useRankings<T extends HomeListCoin>(latest: readonly T[] | undefined, key: string, { holdIncoming = false, anchorOnRelease = false, checkpoint, asOf }: Readonly<{ holdIncoming?: boolean; anchorOnRelease?: boolean; checkpoint?: number; asOf?: number }> = {}) {
  const phone = useSyncExternalStore(subscribeToPhone, onPhone, desktopOnServer);
  const [revision, setRevision] = useState(0);
  const [motionVersion, setMotionVersion] = useState(0);
  const [interaction, setInteraction] = useState({ key, ...noInteraction });
  const focused = interaction.focus === "keyboard" || (!phone && interaction.focus === "pointer");
  const interacting = interaction.key === key && (interaction.pointer || interaction.touch || focused);
  const coins = useLiveCoins(latest, key, { paused: interacting, revision, holdIncoming, checkpoint, asOf });
  const incoming = holdIncoming && latest ? incomingCoinCount(coins, latest) : 0;
  const pending = latest !== undefined && (coins.length !== latest.length || coins.some((coin, index) => homeCoinKey(coin) !== homeCoinKey(latest[index]!)));
  const hold = (change: Partial<ListInteraction>) => setInteraction(previous => ({
    ...(previous.key === key ? previous : { key, ...noInteraction }), ...change,
  }));
  const restoreOffset = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (!interacting) {
      restoreOffset.current?.();
      restoreOffset.current = undefined;
    }
  });
  const release = (list: HTMLElement, change: Partial<ListInteraction>) => {
    if (anchorOnRelease && pending && latest) {
      restoreOffset.current = anchorListReorder(list, new Set(latest.map(homeCoinKey)));
      setMotionVersion(value => value + 1);
    }
    hold(change);
  };
  const interactionProps: HTMLAttributes<HTMLOListElement> = {
    onPointerEnter: event => { if (event.pointerType !== "touch") hold({ pointer: true }); },
    onPointerLeave: event => release(event.currentTarget, { pointer: false }),
    onPointerDown: () => hold({ pointer: true }),
    onPointerUp: event => { if (event.pointerType === "touch") release(event.currentTarget, { pointer: false }); },
    onPointerCancel: event => release(event.currentTarget, { pointer: false }),
    onTouchStart: anchorOnRelease ? () => hold({ touch: true }) : undefined,
    onTouchEnd: anchorOnRelease ? event => { if (!event.touches.length) release(event.currentTarget, { touch: false, pointer: false }); } : undefined,
    onTouchCancel: anchorOnRelease ? event => release(event.currentTarget, { touch: false, pointer: false }) : undefined,
    onFocusCapture: event => hold({ focus: event.target.matches(":focus-visible") ? "keyboard" : "pointer" }),
    onBlurCapture: event => {
      if (!event.currentTarget.contains(event.relatedTarget)) {
        setMotionVersion(value => value + 1);
        release(event.currentTarget, { focus: null });
      }
    },
  };
  const skipKeyboardMotion = (detail: number) => { if (detail === 0) setMotionVersion(value => value + 1); };
  return {
    coins, pending, incoming, motionVersion, interactionProps,
    update(detail: number) {
      skipKeyboardMotion(detail);
      setRevision(value => value + 1);
    },
  };
}

export type Rankings = ReturnType<typeof useRankings>;
