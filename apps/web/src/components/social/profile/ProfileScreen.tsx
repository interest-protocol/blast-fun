"use client";

import { personName } from "@blast/core/web/format.ts";

import { useState, type ReactNode } from "react";

import { usePublishHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import type { SocialProfileMutuals } from "@blast/core/web/contracts/profile-page.ts";
import type { SocialProfile } from "@blast/core/web/contracts/profiles.ts";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { socialProfileItemsPath } from "@blast/core/web/contracts/profiles.ts";

import { FeedList } from "../FeedList";
import { IdentityCard } from "./IdentityCard";
import { MoneyPill } from "./MoneyPill";
import { ProfilePrivateNote } from "./ProfilePrivateNote";
import { ProfileBoard, type ProfileTab } from "./ProfileBoard";
import { ProfileHistory } from "./ProfileHistory";
import { ProfilePositions } from "./ProfilePositions";
import board from "./profile-board.module.css";
import styles from "./Profile.module.css";
import { PILL_PENDING, type MoneyPill as Pill } from "./profile-pill";
import { NO_POSITION_COLUMNS, type PositionColumns, type PositionRow } from "./profile-positions";
import type { Loadable } from "./use-profile-data";

export type ProfileScreenProfile = Omit<SocialProfile, "as_of">;

/** How many positions a tab shows before "Show more"; a fifty-position wallet is three presses, not a scroll of fifty. */
export const POSITIONS_PAGE = 25;

export type ProfileScreenData = Readonly<{
  /** The viewer owns this profile (browser only). */
  own: boolean;
  mutuals: Loadable<SocialProfileMutuals>;
  /** The money pill's figures; `PILL_PENDING` until a read lands. */
  pill?: Pill;
  /** The positions; null when the read could not answer, which is not an empty wallet. */
  positions?: readonly PositionRow[] | null;
  /** The columns the page settled on, so none vanishes under a reader. */
  columns?: PositionColumns;
  hidden?: boolean;
  /** The export control, drawn beside the tabs on one's own profile. */
  exportControl?: ReactNode;
}>;

/**
 * The profile page (Jose, 2026-11-28): a money pill at the top, then Positions, History and Posts.
 *
 * **The shell is not this page's to draw.** Home's header, the portfolio drawer and the rail come
 * from `(app)/layout.tsx` through `SocialShell`, and this page lends the header the one thing only it
 * has — whose profile this is — through `usePublishHeaderExtras`, exactly as the coin page lends its
 * back link. There is no `PageHeader` here any more: one header in the app.
 *
 * Presentational. The figures come from `ProfileView`, which reads them from the portfolio read the
 * shell has already made, so this page adds no request of its own.
 */
export function ProfileScreen({
  profile,
  data,
  onEdit,
  nowMs,
  sheet,
  loading = false,
}: Readonly<{ profile: ProfileScreenProfile; data: ProfileScreenData; nowMs: number; onEdit: () => void; sheet?: ReactNode; loading?: boolean }>) {
  const { own, pill = PILL_PENDING, positions = null, columns = NO_POSITION_COLUMNS } = data;
  const [tab, setTab] = useState<ProfileTab>("positions");
  const [shown, setShown] = useState(POSITIONS_PAGE);
  const name = personName(profile);
  const hiddenFromVisitor = profile.private && !own;
  const pageLabel = loading
    ? { "aria-busy": true, "aria-label": "Loading profile", "data-route-loading": "profile", inert: true }
    : { "aria-labelledby": "profile-name" };
  return (
    <>
      {loading ? <span className="sr" role="status">Loading profile</span> : null}
      <ProfileHeaderLead>{name}</ProfileHeaderLead>
      <article {...pageLabel} className={styles.page}>
        <IdentityCard
          loading={loading}
          mutuals={data.mutuals}
          onEdit={onEdit}
          own={own}
          profile={profile}
        />
        {hiddenFromVisitor ? (
          <ProfilePrivateNote />
        ) : (
          <div className={board.board}>
            <MoneyPill label={own ? "Portfolio" : `${name}'s portfolio`} pending={pill.total === null} pill={pill} />
            <ProfileBoard onTabChange={setTab} tab={tab} tools={data.exportControl}>
              {tab === "positions" ? (
                <ProfilePositions
                  columns={columns}
                  onShowMore={() => setShown((count) => count + POSITIONS_PAGE)}
                  rows={positions ?? []}
                  shown={shown}
                />
              ) : tab === "history" ? (
                <ProfileHistory />
              ) : (
                <div className={board.panel}>
                  <FeedList
                    empty={<EmptyState title="No posts yet" />}
                    endpoint={socialProfileItemsPath(profile.callsign)}
                    heading={`@${profile.callsign}'s posts`}
                    initial={null}
                    nowMs={nowMs}
                  />
                </div>
              )}
            </ProfileBoard>
          </div>
        )}
        {sheet}
      </article>
    </>
  );
}

/**
 * Whose profile this is, lent to the shell's header.
 *
 * Its own component because `usePublishHeaderExtras` takes it back when the component unmounts, so a
 * name from a profile the reader has left never outlives the page that lent it.
 */
function ProfileHeaderLead({ children }: Readonly<{ children: ReactNode }>) {
  usePublishHeaderExtras({ buy: null, lead: <span id="profile-name">{children}</span> });
  return null;
}
