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

export async function shareProfile(callsign: string, displayName?: string | null): Promise<void> {
  const url = new URL(profilePath(callsign), window.location.origin).toString();
  const title = displayName ? `${displayName} on Blast` : `@${callsign} on Blast`;
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return;
    } catch (error) {
      // Dismissing the sheet is a decision, not a failure: copying anyway would put a link on the
      // clipboard nobody asked for. Only a browser that refused the sheet falls through.
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
  }
  await copyProfileLink(callsign);
}

export async function copyProfileLink(callsign: string) {
  const url = new URL(profilePath(callsign), window.location.origin).toString();
  try {
    await navigator.clipboard.writeText(url);
    kitToast({ tone: "ok", text: "Profile link copied" });
    return true;
  } catch {
    const message = diagnosticMessage("Copying is blocked here. Copy the address from the bar.", { code: "clipboard_blocked" });
    kitToast({ tone: "err", text: <DiagnosticText message={message} />, wrapText: true });
    return false;
  }
}
