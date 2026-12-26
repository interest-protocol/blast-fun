/** The keys Next's router keeps in history state; a state without them makes the router adopt the new URL. */
const NEXT_HISTORY_KEYS = new Set(["__NA", "__PRIVATE_NEXTJS_INTERNALS_TREE"]);

/** Changes the address in place, with no new entry and no request. `mark` joins what the entry already keeps. */
export function replaceUrl(url: URL, mark: Readonly<Record<string, unknown>> = {}): void {
  // Next's own keys are left out of the state, so its router takes the new URL as its own.
  const state = Object.entries((window.history.state ?? {}) as Record<string, unknown>).filter(([key]) => !NEXT_HISTORY_KEYS.has(key));
  window.history.replaceState({ ...Object.fromEntries(state), ...mark }, "", url);
}
