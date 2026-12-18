import { Tag } from "../../kit/Tag.tsx";
import { serviceSaid, serviceWord, type HolderService } from "./service-wallets.ts";

/**
 * The holder rows' service-wallet pill. A holder blast-infra lists as a service, tagged in its row: the kind's word ("Router", "Blast"),
 * its name on hover and for screen readers. Every holder list that can show a service uses this.
 */
export function ServiceTag({ service }: Readonly<{ service: HolderService | null | undefined }>) {
  if (!service) return null;
  return <Tag title={service.name}><span aria-hidden="true">{serviceWord(service.kind)}</span><span className="vh">{serviceSaid(service)}</span></Tag>;
}
