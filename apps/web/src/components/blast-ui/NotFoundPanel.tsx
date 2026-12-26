import { KitButtonLink } from "./kit/KitButton.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { HelmetMark } from "./Icons.tsx";
import styles from "./NotFoundPanel.module.css";

/** What an address named that is not there, and the useful way on from it. */
export type MissingThing = Readonly<{ title: string; hint: string; next: Readonly<{ href: string; label: string }> }>;

/**
 * The one Blast 404, for every route that can miss: the root layout's catch-all, the launchpad, a
 * presale path and a social page (Jose approved it 2026-12-10). It is `EmptyState`, the System
 * board's one not-found message, in its `page` variant: the helmet in its pink glow, the code,
 * what happened, and the two ways on. Two actions rather than a slot's one, because a reader who
 * landed nowhere has two useful moves and the board shows both.
 *
 * The heading reads "Off the board", and carries "page not found" for a reader who hears a
 * heading list rather than seeing the 404 above it.
 *
 * `launch` is false where `/launch` does not exist, so the second action never leads to another
 * 404. Only the routes outside the social layout can be in that position, and they read the flag.
 *
 * `missing` says what the address named, when the route knows: a person, a coin, a post, a vesting.
 *
 * The glow breathes, and stops under `prefers-reduced-motion: reduce`. It is the page's only
 * motion and it is decoration: nothing on this page is a live figure, so nothing here claims to be.
 */
export function NotFoundPanel({ launch = true, missing }: Readonly<{ launch?: boolean; missing?: MissingThing }> = {}) {
  return (
    <EmptyState
      action={<>
        <KitButtonLink href="/" variant="primary">Back to Home</KitButtonLink>
        {missing ? <KitButtonLink href={missing.next.href}>{missing.next.label}</KitButtonLink>
          : launch ? <KitButtonLink href="/launch">Launch a coin</KitButtonLink> : null}
      </>}
      page
      heading={1}
      illustration={<>
        <span aria-hidden="true" className={styles.mark}><HelmetMark className={styles.helmet} /></span>
        <p aria-hidden="true" className={styles.code}>404</p>
      </>}
      title={<>{missing?.title ?? "Off the board"}<span className="vh"> — page not found</span></>}
    >
      {missing?.hint ?? "This page doesn’t exist. The market is still running."}
    </EmptyState>
  );
}
