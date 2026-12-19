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

/** The Share button says "Link copied" in place itself, so a copy here raises no toast. */
export async function shareProfile(callsign: string, displayName?: string | null): Promise<ShareOutcome> {
  const url = new URL(profilePath(callsign), window.location.origin).toString();
  const title = displayName ? `${displayName} on Blast` : `@${callsign} on Blast`;
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch (error) {
      // Dismissing the sheet is a decision, not a failure: copying anyway would put a link on the
      // clipboard nobody asked for. Only a browser that refused the sheet falls through.
      if (error instanceof DOMException && error.name === "AbortError") return "dismissed";
    }
  }
  return await copyProfileLink(callsign, false) ? "copied" : "failed";
}

/** `announce`: a toast for a copy whose control does not confirm it in place. */
export async function copyProfileLink(callsign: string, announce = true) {
  const url = new URL(profilePath(callsign), window.location.origin).toString();
  try {
    await navigator.clipboard.writeText(url);
    if (announce) kitToast({ tone: "ok", text: "Profile link copied" });
    return true;
  } catch {
    const message = diagnosticMessage("Copying is blocked here. Copy the address from the bar.", { code: "clipboard_blocked" });
    kitToast({ tone: "err", text: <DiagnosticText message={message} />, wrapText: true });
    return false;
  }
}
