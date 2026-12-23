/*
 * The Posts tab's line icons, as the board draws them: 24 px views, a 1.8 stroke in the text colour.
 * The desktop card adds the kit's `i` class (sized by kit.css); the phone sizes them by `.hp-act > svg`.
 */
import type { ReactNode } from "react";

function Line({ d, className }: Readonly<{ d: string; className?: string }>): ReactNode {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
      strokeWidth="1.8" viewBox="0 0 24 24">
      <path d={d} />
    </svg>
  );
}

/** Reply: a speech bubble. */
export function ReplyIcon({ className }: Readonly<{ className?: string }>) {
  return <Line className={className} d="M20 12a8 8 0 0 1-11.6 7.1L4 20l.9-4.4A8 8 0 1 1 20 12z" />;
}

/** Rocket: the post's cheer. */
export function RocketIcon({ className }: Readonly<{ className?: string }>) {
  return <Line className={className} d="M5 15c-1 1-1.5 3.5-1.5 5.5 2 0 4.5-.5 5.5-1.5M14.5 4.5c2.5-1 5-1 5-1s0 2.5-1 5L12 15l-3-3zM9 12l-3-.5 2.5-3 3.5.5M12 15l.5 3 3-2.5-.5-3.5" />;
}

/** Share: an arrow out of a tray; the phone's tray is a little taller. */
export function ShareIcon({ className, form }: Readonly<{ className?: string; form: "desktop" | "phone" }>) {
  return (
    <Line className={className}
      d={form === "desktop" ? "M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" : "M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"} />
  );
}

/** The check the share button shows once the link is copied. */
export function SharedIcon({ className }: Readonly<{ className?: string }>) {
  return <Line className={className} d="m5 12.5 4.5 4.5L19 7.5" />;
}

/** The new-posts pill's up arrow: a heavier stroke, 2.4 on desktop and 2.2 on the phone. */
export function UpArrowIcon({ form }: Readonly<{ form: "desktop" | "phone" }>) {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
      strokeWidth={form === "desktop" ? "2.4" : "2.2"} viewBox="0 0 24 24">
      <path d="M12 19V5M6 11l6-6 6 6" />
    </svg>
  );
}
