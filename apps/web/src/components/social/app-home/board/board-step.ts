import { keepLists } from "#web/components/blast-ui/list-restoration.ts";

/** Whether Back leaves the board and nothing else. */
export const onTop = () => Boolean((window.history.state as { board?: boolean } | null)?.board);

/**
 * The board lies on top of Home in the browser's history, so the phone's Back leaves only the board (`left`). Home never
 * goes away under it: none of its lists is restored. Until `signal` ends.
 */
export function layBoard(signal: AbortSignal, left: () => void): void {
  const step = () => { if (!onTop()) window.history.pushState({ ...window.history.state, board: true }, ""); };
  // Safari's Back passes over a step that no press made, and would leave the site. After a hold, the press is done when the finger lifts.
  if (navigator.userActivation?.isActive) step();
  else for (const press of ["pointerup", "keyup"]) window.addEventListener(press, step, { capture: true, once: true, signal });
  window.addEventListener("popstate", () => { if (!onTop()) left(); }, { signal });
  keepLists(signal);
}

/** Every other way out takes that same step back. */
export function liftBoard(): void {
  if (!onTop()) return;
  keepLists();
  window.history.back();
}
