import { showProfileSection } from "../../blast-ui/nav.ts";
import { useProfileSection } from "../../blast-ui/use-profile-section.ts";
import { useEffect, useRef, type MouseEvent } from "react";

export function useProfileTool(own: boolean) {
  const section = useProfileSection();
  const opener = useRef<{ id: string; phone: string } | null>(null);
  useEffect(() => {
    if (!own) return;
    if (section) {
      opener.current = {
        id: window.history.state?.profileReturn ?? "profile-link-" + section.slice(1),
        phone: section === "#history" || section === "#presales" || section === "#theses" ? "phone-activity"
          : section === "#settings" ? "phone-settings" : "phone-rewards",
      };
    } else if (opener.current) {
      // Direct links or a resize can leave the original opener in the hidden menu.
      const { id, phone } = opener.current;
      const visible = [id, phone, "profile-link-profile"]
        .map(key => document.getElementById(key))
        .find(node => node?.getClientRects().length);
      // Focus returns without scrolling the page, so Profile stays where the reader left it.
      if (!document.activeElement?.matches("#profile-link-profile, #phone-profile")) visible?.focus({ preventScroll: true });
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
