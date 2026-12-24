"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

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
 * - `openSearch` (rail Search, top-bar search icon, `/`),
 *   `openFund` (creator fees), `openDeposit` (the wallet's and the portfolio card's Deposit, Settings' Deposit), `openWithdraw`
 *   (the wallet's and Settings' Withdraw), `openBridge` (Bridge beside them) and `openCoin` (a coin row of the profile's holdings) do nothing.
 *
 * An action may take one argument: `openCoin`
 * the coin's key (UI-14), `openTrade` the side and the sale's coin
 * (`coins/swap-model.ts` `encodeTradeAction`, R3-34; none opens the plain
 * swap, USDC for SUI: Blast mode's dock Swap).
 */

/** A registered action: the argument is the caller's (a coin key), or none. */
export type ShellActionHandler = (argument?: string) => void;

type Registry = Readonly<{
  register: (name: ShellActionName, handler: ShellActionHandler) => () => void;
  /** Runs the registered handler with `argument`; false when none is registered. */
  run: (name: ShellActionName, argument?: string) => boolean;
}>;

const NO_REGISTRY: Registry = { register: () => () => undefined, run: () => false };
const ShellActionsContext = createContext<Registry>(NO_REGISTRY);
/** Whether the phone's Profile menu opened the sheet on screen, and the way to say so. */
const FromProfileMenuContext = createContext<readonly [boolean, (from: boolean) => void]>([false, () => undefined]);

/** Provides the registry; the app shell mounts it. */
export function ShellActionsProvider({ children }: Readonly<{ children: ReactNode }>) {
  // Newest registration wins; when it leaves, the one before it runs again. Home mounts its phone and desktop
  // trees together until the width is known, and both register some actions: the one that stays must keep its own.
  const handlers = useRef(new Map<ShellActionName, ShellActionHandler[]>());
  const registry = useMemo<Registry>(
    () => ({
      register(name, handler) {
        handlers.current.set(name, [...(handlers.current.get(name) ?? []), handler]);
        return () => {
          const rest = (handlers.current.get(name) ?? []).filter((entry) => entry !== handler);
          if (rest.length) handlers.current.set(name, rest);
          else handlers.current.delete(name);
        };
      },
      run(name, argument) {
        const handler = handlers.current.get(name)?.at(-1);
        if (!handler) return false;
        handler(argument);
        return true;
      },
    }),
    [],
  );
  const [fromMenu, setFromMenu] = useState(false);
  // On a desktop these sheets open from other places, so a window narrowed over one offers no way back to a menu that did not open it.
  if (!usePhoneLayout() && fromMenu) setFromMenu(false);
  const trail = useMemo(() => [fromMenu, setFromMenu] as const, [fromMenu]);
  return <ShellActionsContext value={registry}><FromProfileMenuContext value={trail}>{children}</FromProfileMenuContext></ShellActionsContext>;
}

/** Runs shell actions by name (the rail, top bar and shortcuts use it). */
export function useShellActions(): Registry["run"] {
  return useContext(ShellActionsContext).run;
}

/** Opens a sheet from the phone's Profile menu, so the sheet offers Back. */
export function useOpenFromProfileMenu(): (open: () => void) => void {
  const [, setFromMenu] = useContext(FromProfileMenuContext);
  return (open) => {
    setFromMenu(true);
    open();
  };
}

/** Back in a sheet the phone's Profile menu opened: closes it and opens the menu again. */
export function useBackToProfileMenu(close: () => void): (() => void) | undefined {
  const run = useShellActions();
  const [fromMenu] = useContext(FromProfileMenuContext);
  return fromMenu ? () => {
    close();
    run("openProfileMenu");
  } : undefined;
}

/** Registers `handler` as the shell's `name` action while the caller is mounted. */
export function useShellAction(name: ShellActionName, handler: ShellActionHandler): void {
  const { register } = useContext(ShellActionsContext);
  const latest = useRef(handler);
  // A layout effect: every commit's layout effects run before any passive effect, so an action run from a
  // caller's effect reaches the handler from the same render (sign-in sees the viewer who just signed out).
  useLayoutEffect(() => {
    latest.current = handler;
  }, [handler]);
  useEffect(() => register(name, (argument) => latest.current(argument)), [name, register]);
}
