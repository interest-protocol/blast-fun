import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";

/** Where the presale form cannot be drawn, the presale's own page still takes the commitment. */
export function PresalePageLink({ sale, onClose }: Readonly<{ sale: Readonly<{ presaleId: string }>; onClose: () => void }>) {
  return <KitButtonLink block href={`/presale/${sale.presaleId}`} onClick={onClose} size="xl">Open the presale page</KitButtonLink>;
}
