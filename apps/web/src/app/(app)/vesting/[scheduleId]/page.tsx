import { KitButtonLink, KitReloadLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { coinDisplayAlias } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { VestingReadError } from "@blast/core/modules/vesting/errors.ts";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { VestingDetail } from "#web/components/vesting/VestingDetail.tsx";
import { readVestingFromBackend } from "#web/lib/backend-api/vesting.ts";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
const load = cache(readVestingFromBackend);
type Props = Readonly<{ params: Promise<{ scheduleId: string }> }>;
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { scheduleId } = await params;
  try {
    const { schedule } = await load(scheduleId),
      title = `${coinDisplayAlias(schedule.coin_type)?.symbol ?? schedule.coin_symbol ?? "Coin"} vesting · Blast`;
    const description = `Public ${schedule.terms.kind === "linear" ? "regular" : "custom-date"} vesting schedule on Sui. ${schedule.refund_recipient ? "Cancelable" : "Irrevocable"}. Status: ${schedule.status}.`;
    return {
      title: { absolute: title },
      description,
      alternates: { canonical: `${SITE_ORIGIN}${vestingPath(scheduleId)}` },
      openGraph: {
        title,
        description,
        url: `${SITE_ORIGIN}${vestingPath(scheduleId)}`,
      },
    };
  } catch {
    return { title: { absolute: "Vesting · Blast" }, robots: { index: false } };
  }
}
export default async function VestingPage({ params }: Props) {
  const { scheduleId } = await params;
  const result = await load(scheduleId).then(
    (detail) => ({ detail, error: null }),
    (error: unknown) => ({ detail: null, error }),
  );
  if (result.detail) return <VestingDetail initial={result.detail} />;
  const { error } = result;
  if (error instanceof VestingReadError && error.reason === "not_found")
    notFound();
  // Another read of the same address answers the same, so this one offers a way on instead.
  if (error instanceof VestingReadError && error.reason === "unsupported") {
    return <EmptyState action={<KitButtonLink href="/vesting" size="sm">All vestings</KitButtonLink>} framed heading={1} title="This isn’t a Blast vesting" />;
  }
  return <EmptyState action={<KitReloadLink href={`/vesting/${scheduleId}`}>Try again</KitReloadLink>} framed role="alert" heading={1} title="This vesting couldn’t load" />;
}
