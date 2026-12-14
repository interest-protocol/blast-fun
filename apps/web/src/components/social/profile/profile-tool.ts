import { currentProfileTool, showProfileSection } from "../../blast-ui/nav.ts";
import { useEffect, useRef, useSyncExternalStore, type MouseEvent } from "react";

function subscribe(change: () => void) {
  window.addEventListener("hashchange", change);
  window.addEventListener("popstate", change);
  return () => {
    window.removeEventListener("hashchange", change);
    window.removeEventListener("popstate", change);
  };
}

export function useProfileTool(own: boolean) {
  const section = useSyncExternalStore(subscribe, currentProfileTool, () => null);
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
  showProfileSection(link.hash, link.id);
}
