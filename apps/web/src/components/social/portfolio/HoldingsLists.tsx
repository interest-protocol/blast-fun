"use client";

import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";

import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { ClaimButton } from "#web/components/social/claim/ClaimButton.tsx";
import type { MePresalePosition } from "@blast/core/web/contracts/profile-page.ts";

import { projectClaimPosition } from "../claim/claim-projection";
import { NO_CLAIMS } from "../claim/claim-runner";
import type { ClaimTarget } from "../claim/claims";
import type { Claims } from "../claim/use-claims";
import { presaleCoin, STATUS_LABELS } from "#web/components/blast-ui/blocks/profile/presale-row-model.ts";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { positionView } from "../profile/profile-model";

/** Claims in place where this page can (A-03, A-04); otherwise the presale's own page says why. `said` names what is claimed. */
function PresaleClaim({ target, presaleId, claims, label, said }: Readonly<{ target: ClaimTarget; presaleId: string; claims: Claims; label: string; said: string }>) {
  if (claims.available && claims.supports(target.kind)) return <ClaimButton ariaLabel={said} claims={claims} label={label} small target={target} />;
  return <KitButtonLink aria-label={said} href={presalePath(presaleId)} intent size="xs" variant="primary">{label}</KitButtonLink>;
}

/** One backed presale: what it is worth, where it stands, and Claim when it is ready. Without `claims` it is only to look at: the presale's own page claims. */
export function PositionRow({ position, hidden, nowMs, claims = NO_CLAIMS }: Readonly<{ position: MePresalePosition; hidden: boolean; nowMs: number; claims?: Claims }>) {
  const { presale } = position;
  const { claim, note, sub, tone, value } = positionView(projectClaimPosition(position, claims), hidden, nowMs);
  const said = `Claim ${presale.symbol}` + (claim?.kind === "claim_refund" ? " refund" : "");
  return <CoinRow {...presaleCoin(presale)} action={claim ? <PresaleClaim claims={claims} label="Claim" said={said} presaleId={presale.presale_id} target={claim} /> : null}
    note={note} noteTone={tone} sub={sub} tag={{ text: STATUS_LABELS[presale.status], tone: null }} value={value} />;
}
