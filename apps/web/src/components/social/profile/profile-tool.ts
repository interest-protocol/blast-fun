import { useSyncExternalStore, type MouseEvent } from "react";

function subscribe(change: () => void) {
  window.addEventListener("hashchange", change);
  return () => window.removeEventListener("hashchange", change);
}

function currentTool() {
  const section = window.location.hash;
  return section === "#settings" || section === "#invites" || section === "#claims" ? section : null;
}

export function useProfileTool(own: boolean) {
  const section = useSyncExternalStore(subscribe, currentTool, () => null);
  return own ? section : null;
}

export function openProfileTool(event: MouseEvent<HTMLAnchorElement>) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  window.location.hash = event.currentTarget.hash;
}
