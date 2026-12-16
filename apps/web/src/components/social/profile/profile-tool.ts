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
  const opener = useRef<{ id: string; phone: string } | null>(null);
  useEffect(() => {
    if (!own) return;
    if (section) {
      opener.current = {
        id: window.history.state?.profileReturn ?? "profile-link-" + section.slice(1),
        phone: section === "#history" ? "phone-history"
          : section === "#invites" || section === "#settings" ? "phone-account" : "phone-rewards",
      };
    } else if (opener.current) {
      // Direct links or a resize can leave the original opener in the hidden menu.
      const { id, phone } = opener.current;
      const visible = [id, phone, "profile-link-profile"]
        .map(key => document.getElementById(key))
        .find(node => node?.getClientRects().length);
      visible?.focus();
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
