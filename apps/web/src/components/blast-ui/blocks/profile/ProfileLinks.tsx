import { PROFILE_LINK_KINDS, PROFILE_LINKS, profileLinkUrl, type ProfileLinkKind, type ProfileLinks as Links } from "@blast/core/web/contracts/profile-links.ts";
import { FomoIcon, PumpFunIcon, TelegramIcon, XLogo, YouTubeIcon } from "../../Icons.tsx";

const ICONS = { telegram: TelegramIcon, youtube: YouTubeIcon, pump: PumpFunIcon, fomo: FomoIcon } as const;

export function ProfileLinkIcon({ kind }: Readonly<{ kind: ProfileLinkKind }>) {
  const Icon = ICONS[kind];
  return <Icon />;
}

/**
 * Where else to find them. X leads with its name, because Blast checked that account. The others are
 * their own word, so each says only where it goes; the name is on hover and in the spoken label.
 */
export function ProfileLinks({ x, links }: Readonly<{ x: string | null; links?: Links }>) {
  return <>
    {x ? <a aria-label={`@${x} on X (opens in a new tab)`} href={`https://x.com/${encodeURIComponent(x)}`} rel="noopener noreferrer" target="_blank">
      <XLogo /><span>@{x}</span>
    </a> : null}
    {PROFILE_LINK_KINDS.map(kind => {
      const handle = links?.[kind];
      const { label } = PROFILE_LINKS[kind];
      return handle ? <a key={kind} aria-label={`${label}: ${handle} (opens in a new tab)`} href={profileLinkUrl(kind, handle)} rel="noopener noreferrer nofollow ugc" target="_blank" title={handle}>
        <ProfileLinkIcon kind={kind} /><span>{label}</span>
      </a> : null;
    })}
  </>;
}
