"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";

import type { FeelSignal } from "./feel-cues.ts";
import type { FeelPlayOptions } from "./feel-gate.ts";
import type { FeelAudio } from "./feel-mount.ts";
import { FeelScope } from "./feel-scope.ts";
import { setSoundEnabled, useSoundEnabled } from "./feel-sound-pref.ts";
import type { SoundFile } from "./sound-clips.ts";
import { useSoundLevels } from "./sound-levels.ts";
import type { CoinSoundSource } from "./coin-sounds.ts";
import { useReducedMotion } from "#web/components/ui-libraries/browser-prefs.ts";

/**
 * The page's sounds and touch feedback, mounted once for the app.
 *
 * Nobody pays for sound they did not ask for: the player is a separate chunk that loads once the page is idle
 * and only while a sound switch is on, and the sound files download on the first press after that.
 */
export type FeelContextValue = Readonly<{
  /** Trades and alerts sound on this device. */
  soundEnabled: boolean;
  setSoundEnabled: (enabled: boolean) => void;
  /** Plays one cue; nothing while its switch is off, before the reader's first press, or in a hidden tab. Never throws. */
  play: (signal: FeelSignal, options?: FeelPlayOptions) => void;
  /** Plays the trades of the coin the page is about, until the returned function runs. */
  follow: (source: CoinSoundSource) => () => void;
  /** Gets the player ready before a press on a Sound control, so that press can start it. */
  prepare: () => Promise<void>;
  /** Lets the reader hear what a Sound control just changed. */
  preview: (file: SoundFile) => void;
  /** False when the reader asked for reduced motion: the layer then animates nothing. */
  motion: boolean;
  /** Whether a provider is above: false means the layer is simply not mounted here. */
  provided: boolean;
  /**
   * The layer's lifecycle scope, for anything that needs a cleanable timer,
   * frame, listener or node. A ref rather than a value, so mounting the scope
   * costs no render and no consumer re-renders when it appears; it is read
   * inside handlers and effects, never during render.
   */
  scopeRef: RefObject<FeelScope | null>;
}>;

const NO_SCOPE: RefObject<FeelScope | null> = { current: null };

const INERT: FeelContextValue = Object.freeze({
  soundEnabled: false,
  setSoundEnabled: () => undefined,
  play: () => undefined,
  follow: () => () => undefined,
  prepare: () => Promise.resolve(),
  preview: () => undefined,
  motion: true,
  provided: false,
  scopeRef: NO_SCOPE,
});

const FeelContext = createContext<FeelContextValue>(INERT);

/** Turns trades and alerts on or off. The signed-in shell replaces it with one that keeps the choice on the account. */
export const SoundChoice = createContext<(enabled: boolean) => void>(setSoundEnabled);

const loadAudio = () => import("./feel-mount.ts");

/** Runs `load` once the page has settled, so sound never competes with what the trader came to see. */
function whenIdle(load: () => void): () => void {
  // Safari has no idle callback.
  if (typeof window.requestIdleCallback !== "function") {
    const timer = window.setTimeout(load, 2_000);
    return () => window.clearTimeout(timer);
  }
  const idle = window.requestIdleCallback(load, { timeout: 5_000 });
  return () => window.cancelIdleCallback(idle);
}

/**
 * The layer, with no feel at all. Anything below reads the context and simply
 * does nothing, so a surface rendered outside the provider (a test, a dev page)
 * still works.
 */
export function useFeel(): FeelContextValue {
  return useContext(FeelContext);
}

export function useFeelSound(): Pick<FeelContextValue, "play" | "soundEnabled" | "setSoundEnabled"> {
  const { play, soundEnabled, setSoundEnabled: set } = useFeel();
  return useMemo(() => ({ play, soundEnabled, setSoundEnabled: set }), [play, soundEnabled, set]);
}

/** Whether the layer may animate. False under `prefers-reduced-motion: reduce`. */
export function useFeelMotion(): boolean {
  return useFeel().motion;
}

export function FeelProvider({ children }: Readonly<{ children: ReactNode }>) {
  const soundEnabled = useSoundEnabled();
  const { taps } = useSoundLevels();
  const reducedMotion = useReducedMotion();
  const audioRef = useRef<FeelAudio | null>(null);
  const scopeRef = useRef<FeelScope | null>(null);

  useEffect(() => {
    const own = new FeelScope(window);
    scopeRef.current = own;
    return () => {
      own.stop();
      audioRef.current?.dispose();
      audioRef.current = null;
      scopeRef.current = null;
    };
  }, []);

  const prepare = useCallback(async () => {
    if (audioRef.current) return;
    try {
      const { mountPageAudio } = await loadAudio();
      if (scopeRef.current && !audioRef.current) audioRef.current = mountPageAudio(scopeRef.current);
    } catch {
      // The page works without sound; opening the Sound controls tries again.
    }
  }, []);
  const wanted = soundEnabled || taps;
  useEffect(() => (wanted && !audioRef.current ? whenIdle(() => void prepare()) : undefined), [prepare, wanted]);

  const play = useCallback<FeelContextValue["play"]>((signal, options) => audioRef.current?.play(signal, options), []);
  const follow = useCallback<FeelContextValue["follow"]>((source) => audioRef.current?.follow(source) ?? (() => undefined), []);
  const preview = useCallback<FeelContextValue["preview"]>((file) => {
    if (audioRef.current) audioRef.current.preview(file);
    else void prepare();
  }, [prepare]);

  // R3-13: a ball still flying when the route changes goes with the page it was on.
  const pathname = usePathname();
  const shownPath = useRef(pathname);
  useEffect(() => {
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
    scopeRef.current?.releaseNodes();
    audioRef.current?.play({ kind: "navigate" });
  }, [pathname]);

  const value = useMemo<FeelContextValue>(
    () => ({ soundEnabled, setSoundEnabled, play, follow, prepare, preview, motion: !reducedMotion, provided: true, scopeRef }),
    [soundEnabled, play, follow, prepare, preview, reducedMotion],
  );

  return <FeelContext value={value}>{children}</FeelContext>;
}
