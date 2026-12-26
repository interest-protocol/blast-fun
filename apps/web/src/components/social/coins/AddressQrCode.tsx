import { QrCode } from "#web/components/blast-ui/QrCode.tsx";

export function AddressQrCode({ address }: Readonly<{ address: string }>) {
  return <QrCode value={address} label="Deposit address QR code" />;
}
