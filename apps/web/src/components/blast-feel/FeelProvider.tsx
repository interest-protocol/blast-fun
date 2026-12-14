"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";

import type { FeelSignal } from "./feel-cues.ts";
import type { FeelPlayOptions } from "./feel-gate.ts";
import { FeelScope } from "./feel-scope.ts";
import { setSoundEnabled, useSoundEnabled } from "./feel-sound-pref.ts";
import { useReducedMotion } from "#web/components/ui-libraries/browser-prefs.ts";

/** Keep saved preferences for a future return of sound effects. */
export type FeelContextValue = Readonly<{
  soundEnabled: boolean;
  setSoundEnabled: (enabled: boolean) => void;
  /** Actions still report cues, but the app never loads the synthesizer. */
  play: (signal: FeelSignal, options?: FeelPlayOptions) => void;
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
  motion: true,
  provided: false,
  scopeRef: NO_SCOPE,
});

const FeelContext = createContext<FeelContextValue>(INERT);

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
  const reducedMotion = useReducedMotion();
  const scopeRef = useRef<FeelScope | null>(null);

  useEffect(() => {
    const own = new FeelScope(window);
    scopeRef.current = own;
    return () => {
      own.stop();
      scopeRef.current = null;
    };
  }, []);

  // R3-13: a ball still flying when the route changes goes with the page it was on.
  const pathname = usePathname();
  const shownPath = useRef(pathname);
  useEffect(() => {
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
    scopeRef.current?.releaseNodes();
  }, [pathname]);

  const value = useMemo<FeelContextValue>(
    () => ({ soundEnabled, setSoundEnabled, play: INERT.play, motion: !reducedMotion, provided: true, scopeRef }),
    [soundEnabled, reducedMotion],
  );

  return <FeelContext value={value}>{children}</FeelContext>;
}
