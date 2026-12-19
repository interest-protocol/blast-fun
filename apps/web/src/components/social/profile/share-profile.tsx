"use client";

/*
 * Share this profile: the phone's own share sheet where there is one, and the link on the clipboard
 * everywhere else. The link is the canonical `/@<callsign>`, so whoever opens it lands on the page
 * that now holds everything.
 */
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";

/** What a Share press did: the share sheet took it, the trader closed the sheet, or the link went to the clipboard (or could not). */
export type ShareOutcome = "shared" | "dismissed" | "copied" | "failed";

/**
 * `sheet`: offer the device's share sheet when it has one. A desktop's Share copies instead (its sheet is a detour from
 * the link it wants), so the profile's desktop button passes false. Every copy confirms in place, never in a toast.
 */
export async function shareProfile(callsign: string, displayName?: string | null, sheet = true): Promise<ShareOutcome> {
  const url = new URL(profilePath(callsign), window.location.origin).toString();
  const title = displayName ? `${displayName} on Blast` : `@${callsign} on Blast`;
  if (sheet && navigator.share) {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch (error) {
      // Dismissing the sheet is a decision, not a failure: copying anyway would put a link on the
      // clipboard nobody asked for. Only a browser that refused the sheet falls through.
      if (error instanceof DOMException && error.name === "AbortError") return "dismissed";
    }
  }
  return await copyProfileLink(callsign) ? "copied" : "failed";
}

/** The profile link on the clipboard. Its control confirms a copy in place; only a blocked copy raises a toast. */
export async function copyProfileLink(callsign: string) {
  const url = new URL(profilePath(callsign), window.location.origin).toString();
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    const message = diagnosticMessage("Copying is blocked here. Copy the address from the bar.", { code: "clipboard_blocked" });
    kitToast({ tone: "err", text: <DiagnosticText message={message} />, wrapText: true });
    return false;
  }
}
