import { z } from "zod";

/**
 * The places a trader links from their profile besides X, which Blast verifies on its own. These are the
 * trader's word: a handle is stored, never an address, and the address is always built here from a fixed host.
 * Fomo's comes from the `/profile/*` its own app opens (`fomo.family/.well-known/apple-app-site-association`).
 */
export const PROFILE_LINKS = {
  telegram: { label: "Telegram", hosts: ["t.me", "telegram.me"], page: /^(\w+)$/, handle: /^[A-Za-z]\w{3,31}$/, url: "https://t.me/" },
  youtube: { label: "YouTube", hosts: ["youtube.com", "m.youtube.com"], page: /^(@[^/]+|channel\/[^/]+)/, handle: /^(?:channel\/UC[\w-]{22}|@[A-Za-z0-9][\w.-]{2,29})$/, url: "https://www.youtube.com/" },
  pump: { label: "Pump.fun", hosts: ["pump.fun"], page: /^profile\/([^/]+)$/, handle: /^[A-Za-z0-9_][\w.-]{0,63}$/, url: "https://pump.fun/profile/" },
  fomo: { label: "Fomo", hosts: ["fomo.family"], page: /^(?:profile|u)\/([^/]+)$/, handle: /^[A-Za-z0-9_][\w.-]{0,31}$/, url: "https://fomo.family/profile/" },
} as const;

export type ProfileLinkKind = keyof typeof PROFILE_LINKS;
export const PROFILE_LINK_KINDS = Object.keys(PROFILE_LINKS) as readonly ProfileLinkKind[];

const handles = {
  telegram: z.string().regex(PROFILE_LINKS.telegram.handle),
  youtube: z.string().regex(PROFILE_LINKS.youtube.handle),
  pump: z.string().regex(PROFILE_LINKS.pump.handle),
  fomo: z.string().regex(PROFILE_LINKS.fomo.handle),
};
const cleared = z.literal("");

export const profileLinksSchema = z.strictObject(handles).partial();
export type ProfileLinks = Readonly<z.infer<typeof profileLinksSchema>>;

/** What an edit sends: a handle sets a link, an empty text removes it, and a service left out keeps its own. */
export const profileLinksEditSchema = z.strictObject({
  telegram: z.union([handles.telegram, cleared]),
  youtube: z.union([handles.youtube, cleared]),
  pump: z.union([handles.pump, cleared]),
  fomo: z.union([handles.fomo, cleared]),
}).partial();

/** The page a handle opens. */
export function profileLinkUrl(kind: ProfileLinkKind, handle: string): string {
  return PROFILE_LINKS[kind].url + handle;
}

/** The path of a pasted address on one of the service's own hosts, or null for anything else. */
function pathOn(kind: ProfileLinkKind, text: string): string | null {
  const address = /^https?:\/\//i.test(text) ? text : "https://" + text;
  const url = z.url().safeParse(address).success ? new URL(address) : null;
  if (!url || !(PROFILE_LINKS[kind].hosts as readonly string[]).includes(url.hostname.replace(/^www\./, ""))) return null;
  return url.pathname.replace(/^\/|\/$/g, "");
}

/** The handle in what a trader typed or pasted: a name, an @name or the profile's address. Null when it is none of them. */
export function profileLinkHandle(kind: ProfileLinkKind, input: string): string | null {
  const { handle, page } = PROFILE_LINKS[kind];
  const text = input.trim();
  const path = pathOn(kind, text);
  const name = text.replace(/^@/, "");
  // YouTube keeps its @, so a bare name is tried both ways.
  const typed = path === null ? [name, "@" + name] : [page.exec(path)?.[1] ?? ""];
  return typed.find(value => handle.test(value)) ?? null;
}
