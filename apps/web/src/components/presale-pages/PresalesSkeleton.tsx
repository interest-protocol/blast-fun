import { SkeletonBox, SkeletonRows, SkeletonText as Text } from "#web/components/blast-ui/Skeleton.tsx";

import { cx, presaleSlots } from "./cx";
import type { PresaleResultLayout } from "./discovery-state";

function Identity({ card = false }: Readonly<{ card?: boolean }>) {
  return (
    <>
      <span data-artwork-size={card ? 50 : 40}><SkeletonBox className={cx(presaleSlots.waitingMark)} /></span>
      <span className={cx("sr-name")}>
        <b><Text>Presale name</Text></b>
        <span><Text>Ticker</Text></span>
      </span>
    </>
  );
}

export function PresaleRowsSkeleton({ layout = "cards", upcoming = false }: Readonly<{
  layout?: PresaleResultLayout;
  upcoming?: boolean;
}>) {
  if (layout === "list") return (
    <SkeletonRows className={cx(presaleSlots.presaleRows)} rowClassName={cx(presaleSlots.saleRow)} count={6} label="Loading presales">
      <Identity />
      <span className={cx("sr-when")}><Text>Time left</Text></span>
      <span className={cx("sr-fill")}><Text>Funding</Text></span>
      <span className={cx("sr-back")}><b><Text>Raise amount</Text></b><span><Text>Backers</Text></span></span>
    </SkeletonRows>
  );
  return (
    <SkeletonRows className={cx(presaleSlots.presaleGrid)} rowClassName={cx("card presale-tile")} count={6} label="Loading presales">
      <div className={cx("tile-link")}>
        <SkeletonBox className={cx(presaleSlots.tileCover)} />
        <span className={cx("tile-identity")}>
          <Identity card />
          <span className={cx("tile-when")}><Text>Time left</Text></span>
        </span>
        {!upcoming && <span className={cx("tile-progress")}><SkeletonBox className={cx(presaleSlots.waitingProgress)} /></span>}
        <span className={cx("tile-amount")}><b><Text>Raise amount</Text></b><Text>Target</Text></span>
        {!upcoming && <span className={cx("tile-backers")}><Text>Backers</Text></span>}
      </div>
    </SkeletonRows>
  );
}

export function PresaleCalendarSkeleton() {
  return (
    <div className={cx("cal-day")}>
      <h3 aria-hidden="true"><span className={cx("cal-date-number")}><Text>Date</Text></span></h3>
      <SkeletonRows className={cx(presaleSlots.calEvents)} rowClassName={cx(presaleSlots.calItem)} count={4} label="Loading scheduled presales">
        <span className={cx("cal-time")}><Text>00:00</Text></span>
        <span className={cx("cal-identity")}><Identity /></span>
        <span className={cx("cal-event")}><Text>Opening</Text></span>
        <span className={cx("cal-target")}><Text>Raise target</Text></span>
        <span className={cx("cal-action")} />
      </SkeletonRows>
    </div>
  );
}
