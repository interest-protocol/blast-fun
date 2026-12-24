/** Past this many characters the address is clipped, so the note stays on a line or two and is read quickly. */
const SHOWN_LIMIT = 40;
const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/u;

/**
 * What a coin's link icon says on hover: its name and where it goes, "Website: meridian.finance",
 * "X: @meridianfx", "Telegram: t.me/meridianfx". The address is shown the way people type it: no
 * scheme, no "www.", no trailing slash, no query; X as a handle; a long one clipped with "…".
 */
export function linkTip(label: string, url: string): string {
  const shown = linkShown(label, url);
  return shown ? `${label}: ${shown}` : label;
}

function linkShown(label: string, url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.host.replace(/^www\./u, "");
  const path = parsed.pathname.replace(/\/+$/u, "");
  const segments = path.split("/").filter(Boolean);
  if (label === "X" && /^(x|twitter)\.com$/u.test(host) && segments.length === 1 && X_HANDLE.test(segments[0]!)) {
    return `@${segments[0]}`;
  }
  const shown = `${host}${path}`;
  return Array.from(shown).length > SHOWN_LIMIT ? `${Array.from(shown).slice(0, SHOWN_LIMIT - 1).join("")}…` : shown;
}
