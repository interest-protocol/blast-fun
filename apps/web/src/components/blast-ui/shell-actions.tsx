"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { EARLY_PRESS_MS } from "./early-choice.ts";
import type { ShellActionName } from "./nav.ts";
import { usePhoneLayout } from "./use-shell-prefs.ts";

export type { ShellActionName } from "./nav.ts";

/**
 * The overlays the shell opens but later sections build (FEATURE-MAP §8, §12,
 * §14.1, §15). The shell's buttons and keyboard shortcuts call these by name;
 * a section mounts its overlay anywhere under the shell and registers the
 * opener with `useShellAction`. With nothing registered:
 *
 * - `openSignIn` falls back to the `/sign-in` page (the control is a link);
 * - `openSearch` (rail Search, top-bar search icon, `/`) and `openEarlySwap` open once registered, unless
 *   the person did something else first;
 * - `openDeposit` (a payment that needs money first) does nothing. The one wallet opens with `openWallet` (`app-home/wallet`).
 *
 * An action may take one argument: `openTrade`
 * the side and the sale's coin (`coins/swap-model.ts` `encodeTradeAction`, R3-34).
 */

/** A registered action: the argument is the caller's (a coin key), or none. */
export type ShellActionHandler = (argument?: string) => void;

/** The shell's own windows. Its buttons answer before these have mounted, so a press in between waits for them. */
const WAITS: ReadonlySet<ShellActionName> = new Set<ShellActionName>(["openSearch", "openEarlySwap"]);
/** Any of these after it means the person moved on. */
const MOVED_ON = ["pointerdown", "wheel", "keydown"] as const;

type Registry = Readonly<{
  register: (name: ShellActionName, handler: ShellActionHandler, fallback: boolean) => () => void;
  /** Runs the registered handler with `argument`; false when none is registered. */
  run: (name: ShellActionName, argument?: string) => boolean;
}>;

const NO_REGISTRY: Registry = { register: () => () => undefined, run: () => false };
const ShellActionsContext = createContext<Registry>(NO_REGISTRY);
const DisplayFromMenuContext = createContext<readonly [boolean, (fromMenu: boolean) => void]>([false, () => undefined]);

/** Provides the registry; the app shell mounts it. */
export function ShellActionsProvider({ children }: Readonly<{ children: ReactNode }>) {
  // Newest registration wins, and a fallback only runs while there is no other; when it leaves, the one before it runs again. Home mounts its phone and desktop
  // trees together until the width is known, and both register some actions: the one that stays must keep its own.
  const handlers = useRef(new Map<ShellActionName, ShellActionHandler[]>());
  const waiting = useRef<Readonly<{ name: ShellActionName; argument?: string; at: number }> | null>(null);
  useEffect(() => {
    // A held Enter repeats its key after the press it made.
    const forget = (event: Event) => { if (!(event as KeyboardEvent).repeat) waiting.current = null; };
    for (const event of MOVED_ON) window.addEventListener(event, forget, { capture: true, passive: true });
    return () => { for (const event of MOVED_ON) window.removeEventListener(event, forget, { capture: true }); };
  }, []);
  const registry = useMemo<Registry>(
    () => ({
      register(name, handler, fallback) {
        const others = handlers.current.get(name) ?? [];
        handlers.current.set(name, fallback ? [handler, ...others] : [...others, handler]);
        const missed = waiting.current;
        if (missed?.name === name) {
          waiting.current = null;
          if (performance.now() - missed.at < EARLY_PRESS_MS) handler(missed.argument);
        }
        return () => {
          const rest = (handlers.current.get(name) ?? []).filter((entry) => entry !== handler);
          if (rest.length) handlers.current.set(name, rest);
          else handlers.current.delete(name);
        };
      },
      run(name, argument) {
        const handler = handlers.current.get(name)?.at(-1);
        if (!handler) {
          if (WAITS.has(name)) waiting.current = { name, argument, at: performance.now() };
          return false;
        }
        handler(argument);
        return true;
      },
    }),
    [],
  );
  const [fromMenu, setFromMenu] = useState(false);
  const displayFromMenu = useMemo(() => [fromMenu, setFromMenu] as const, [fromMenu]);
  return <ShellActionsContext value={registry}><DisplayFromMenuContext value={displayFromMenu}>{children}</DisplayFromMenuContext></ShellActionsContext>;
}

/** Runs shell actions by name (the rail, top bar and shortcuts use it). */
export function useShellActions(): Registry["run"] {
  return useContext(ShellActionsContext).run;
}

/** Back in a sheet that only the phone's Profile menu opens: closes it and opens the menu again. */
export function useBackToProfileMenu(close: () => void): (() => void) | undefined {
  const run = useShellActions();
  const phone = usePhoneLayout();
  return phone ? () => {
    close();
    run("openProfileMenu");
  } : undefined;
}

/**
 * Whether the phone's Profile menu opened Display. A desktop opens it elsewhere, and a turned phone draws it
 * again from the other layout, so neither the width nor the sheet itself can tell.
 */
export function useDisplayFromMenu() {
  return useContext(DisplayFromMenuContext);
}

/**
 * Registers `handler` as the shell's `name` action while the caller is mounted. `fallback`: the shell's own way, for
 * pages without one. A page that has one keeps it, whichever of the two mounts last.
 */
export function useShellAction(name: ShellActionName, handler: ShellActionHandler, fallback = false): void {
  const { register } = useContext(ShellActionsContext);
  const latest = useRef(handler);
  // A layout effect: every commit's layout effects run before any passive effect, so an action run from a
  // caller's effect reaches the handler from the same render (sign-in sees the viewer who just signed out).
  useLayoutEffect(() => {
    latest.current = handler;
  }, [handler]);
  useEffect(() => register(name, (argument) => latest.current(argument), fallback), [name, register, fallback]);
}
