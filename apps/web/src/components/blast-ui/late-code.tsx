import { lazy, useEffect, type ComponentType } from "react";

import { EmptyState } from "./EmptyState.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import { showToast } from "./show-toast.tsx";

/** From the first failure: longer than a tunnel or a lift, short enough that nobody watches an empty place for long. */
const PATIENCE_MS = 15_000;
/** A part nobody waits for, such as an alert, has longer. */
const QUIET_PATIENCE_MS = 10 * 60_000;
const FIRST_WAIT_MS = 1_000;
const LONGEST_WAIT_MS = 30_000;

/** Until the browser says it is online again, or `ms` have passed: some phones never say it. */
function connection(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener("online", done);
  });
}

/** The code `load` imports, asked for again while the connection is away. It fails once `patienceMs` have passed since the first failure. */
export async function lateCode<Code>(load: () => Promise<Code>, patienceMs = PATIENCE_MS): Promise<Code> {
  if (typeof window === "undefined") return load();
  let giveUpAt: number | null = null;
  for (let wait = FIRST_WAIT_MS; ; wait = Math.min(wait * 2, LONGEST_WAIT_MS)) {
    try {
      return await load();
    } catch (error) {
      giveUpAt ??= Date.now() + patienceMs;
      const left = giveUpAt - Date.now();
      if (left <= 0) throw error;
      await connection(Math.min(wait, left));
    }
  }
}

/**
 * A component whose code loads after the page can already be read, or `failed` once `lateCode` gave up.
 *
 * React keeps a failed `lazy` or `dynamic` for good and throws it at each draw, so one small file lost with the
 * connection would replace the whole page with its error, and Try again there could never bring the page back. Here
 * the failure stays in the part's own place.
 */
export function latePart<Props>(load: () => Promise<ComponentType<Props>>, failed: ComponentType<Props>): Promise<ComponentType<Props>> {
  return lateCode(load, failed === nothing ? QUIET_PATIENCE_MS : PATIENCE_MS).catch((error: unknown) => {
    console.error("A part of the page did not load", error);
    return failed;
  });
}

/** `lazy` with `latePart`. A part the server draws too stays a `dynamic`, whose scripts the page names. */
export function lateLazy<Props>(load: () => Promise<ComponentType<Props>>, failed: ComponentType<Props>) {
  return lazy(() => latePart(load, failed).then((Part) => ({ default: Part as ComponentType<Props> })));
}

const reload = () => window.location.reload();

/** Stands where the part would: `name` did not load, and a reload is what brings it. */
export function partFailed(name: string) {
  return function PartFailed() {
    return <EmptyState compact role="alert" title={`${name} did not load`} action={<KitButton size="sm" onClick={reload}>Reload</KitButton>} />;
  };
}

type Closing = Readonly<{ close?: () => void; onClose?: () => void; onClosed?: () => void }>;

/** For a window or a helper without a place on the page: it says so in a toast, and closes what waited for it. */
export function windowFailed(name: string) {
  return function WindowFailed(props: object) {
    const { close, onClose, onClosed }: Closing = props;
    const shut = close ?? onClose ?? onClosed;
    useEffect(() => {
      showToast(`${name} did not load`, { tone: "error", action: { label: "Reload page", onClick: reload }, id: `late-${name}` });
      shut?.();
    }, [shut]);
    return null;
  };
}

/** For an extra nobody asked for by hand: it is left out. */
export function nothing() {
  return null;
}
