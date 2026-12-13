/*
 * The Profile board's own glyphs (its `i-pen`, `i-share`, `i-gear` and `i-mail` symbols), in the
 * kit's drawing: a 24 px view in the text colour. The bolt, the verified check and the X mark are
 * already shared (`BoltIcon`, `VerifiedBadge`, `XLogo`), so they are not repeated here.
 */
import type { ReactNode } from "react";

function Line({ d, className }: Readonly<{ d: string; className?: string }>): ReactNode {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
      strokeWidth="1.7" viewBox="0 0 24 24">
      <path d={d} />
    </svg>
  );
}

/** Edit: the board's pen. */
export function PenIcon({ className }: Readonly<{ className?: string }>) {
  return <Line className={className} d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3Z" />;
}

/** Share: an arrow leaving a tray. */
export function ShareIcon({ className }: Readonly<{ className?: string }>) {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
      strokeWidth="1.7" viewBox="0 0 24 24">
      <path d="M12 15V3.5" /><path d="m8 7 4-3.5L16 7" /><path d="M5 13v6.5h14V13" />
    </svg>
  );
}

/** Settings: the board's filled cog, its teeth at half strength. */
export function GearIcon({ className }: Readonly<{ className?: string }>) {
  return (
    <svg aria-hidden="true" className={className} fill="currentColor" viewBox="0 0 24 24">
      <path d="M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Zm0 6a2.2 2.2 0 1 1 0-4.4 2.2 2.2 0 0 1 0 4.4Z" />
      <path d="M20.3 13.6a8.6 8.6 0 0 0 0-3.2l1.8-1.3-2-3.5-2.1.8a8.4 8.4 0 0 0-2.7-1.6L14.9 2h-4l-.4 2.8c-1 .3-1.9.9-2.7 1.6l-2.1-.8-2 3.5 1.8 1.3a8.6 8.6 0 0 0 0 3.2l-1.8 1.3 2 3.5 2.1-.8c.8.7 1.7 1.3 2.7 1.6l.4 2.8h4l.4-2.8c1-.3 1.9-.9 2.7-1.6l2.1.8 2-3.5-1.8-1.3Z" opacity=".45" />
    </svg>
  );
}

/** Invites: an envelope. */
export function MailIcon({ className }: Readonly<{ className?: string }>) {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 24 24">
      <rect height="13" rx="3" width="18" x="3" y="5.5" /><path d="m4 8 8 5 8-5" />
    </svg>
  );
}
