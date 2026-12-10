import { ButtonLink } from "./Button.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { HelmetMark } from "./Icons.tsx";
import styles from "./NotFoundPanel.module.css";

/**
 * The one Blast 404, for every route that can miss: the root layout's catch-all, the launchpad, a
 * presale path and a social page (Jose approved it 2026-12-10). It is `EmptyState`, the System
 * board's one not-found message, at page size: the helmet in its pink glow, the code, what
 * happened, and the two ways on. Two actions rather than `EmptyState`'s usual one, because a
 * reader who landed nowhere has two useful moves and the board shows both.
 *
 * The glow breathes, and stops under `prefers-reduced-motion: reduce`. It is the page's only
 * motion and it is decoration: nothing on this page is a live figure, so nothing here claims to be.
 */
export function NotFoundPanel() {
  return (
    <EmptyState
      action={
        <div className={styles.acts}>
          <ButtonLink href="/" size="md" variant="primary">Back to Home</ButtonLink>
          <ButtonLink href="/launch" size="md" variant="secondary">Launch a coin</ButtonLink>
        </div>
      }
      className={styles.panel}
      heading={1}
      illustration={<>
        <span aria-hidden="true" className={styles.mark}><HelmetMark className={styles.helmet} /></span>
        <p aria-hidden="true" className={`num ${styles.code}`}>404</p>
      </>}
      title="Off the board"
    >
      This page doesn’t exist. The market is still running.
    </EmptyState>
  );
}
