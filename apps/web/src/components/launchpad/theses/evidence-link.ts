const LINK_TEXT = 60;

/** An evidence link as shown: only https without credentials, labeled by host and path; null otherwise. */
export function evidenceLink(link: string): Readonly<{ href: string; text: string }> | null {
  if (!URL.canParse(link)) return null;
  const url = new URL(link);
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
  const whole = `${url.host}${url.pathname === "/" ? "" : url.pathname}${url.search}`;
  return { href: url.href, text: whole.length > LINK_TEXT ? `${whole.slice(0, LINK_TEXT - 1)}…` : whole };
}
