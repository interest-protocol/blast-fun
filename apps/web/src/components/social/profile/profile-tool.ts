import { useEffect, useRef, useSyncExternalStore, type MouseEvent } from "react";

function subscribe(change: () => void) {
  window.addEventListener("hashchange", change);
  window.addEventListener("popstate", change);
  return () => {
    window.removeEventListener("hashchange", change);
    window.removeEventListener("popstate", change);
  };
}

function currentTool() {
  const section = window.location.hash;
  return section === "#settings" || section === "#invites" || section === "#claims" ? section : null;
}

export function useProfileTool(own: boolean) {
  const section = useSyncExternalStore(subscribe, currentTool, () => null);
  const opener = useRef<string | null>(null);
  useEffect(() => {
    if (!own) return;
    if (section) {
      opener.current = window.history.state?.profileReturn ?? "profile-link-" + section.slice(1);
    } else if (opener.current) {
      const target = document.getElementById(opener.current) ?? document.getElementById("profile-link-claims");
      target?.focus();
      opener.current = null;
    }
  }, [own, section]);
  return own ? section : null;
}

export function openProfileTool(event: MouseEvent<HTMLAnchorElement>) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  const link = event.currentTarget;
  if (currentTool()) {
    // Switching tools keeps a single entry. A direct link still has no overview behind it.
    window.history.replaceState(window.history.state, "", link.hash);
  } else {
    window.history.pushState({ profileReturn: link.id }, "", link.hash);
  }
  window.dispatchEvent(new Event("hashchange"));
}
