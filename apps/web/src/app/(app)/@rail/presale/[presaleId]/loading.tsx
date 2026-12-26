import { cx } from "#web/components/presale-pages/cx.ts";
import { CommitFormLoading } from "#web/components/social/commit/CommitFormParts.tsx";

/** The buy form before its sale is read, as tall as it will be. */
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading presale action" className={cx("card side-box")} data-route-loading="rail" role="status">
      <CommitFormLoading />
    </div>
  );
}
