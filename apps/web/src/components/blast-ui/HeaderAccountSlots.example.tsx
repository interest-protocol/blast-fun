import { HeaderWalletSkeleton, HeaderPendingProfile, HeaderWalletFeedback } from "./HeaderAccountSlots.tsx";
import type { KitExample } from "./kit/catalog/example.ts";
import { HeaderWalletPreview } from "./header-profile-preview.ts";
import { DesktopHeader, DesktopMoneySkeleton } from "./blocks/home/desktop/DesktopHeader.tsx";
import { PhoneHeader } from "./blocks/home/phone/PhoneHeader.tsx";

const examples: KitExample[] = [
  { id: "profile-wallet-placeholder", title: "Loading wallet", frame: "both", render: () => <HeaderWalletSkeleton /> },
  { id: "profile-avatar-pending", title: "Restoring identity", frame: "both", render: () => <HeaderPendingProfile /> },
  { id: "profile-account-pending", title: "Verifying wallet", frame: "both", render: () => <HeaderWalletFeedback error={false} /> },
  { id: "profile-account-error", title: "Account unavailable", frame: "both", render: () => <HeaderWalletFeedback error /> },
  {
    id: "phone-header-served-balance",
    title: "Balance that came with the page, account still loading",
    frame: "phone",
    height: 60,
    render: () => <PhoneHeader accountState="loading" homeHref="#home" wallet={{ value: "$252.50", today: { dir: "up", text: "+2%" } }} />,
  },
  {
    id: "desktop-header-switching",
    title: "Switching wallets, balance pending",
    frame: "desktop",
    height: 64,
    render: () => (
      <HeaderWalletPreview value={{ address: "0xce40263c426e4f8a7f7a0fd8b31051fc79fbc2daba326e274f7e42ab9fdde147" }}>
        <DesktopHeader account={null} accountState="loading" buy={null} switchingWallet money={<DesktopMoneySkeleton switching />} />
      </HeaderWalletPreview>
    ),
  },
  {
    id: "desktop-header-switching-cached",
    title: "Switching wallets, cached amounts withheld",
    frame: "desktop",
    height: 64,
    render: () => (
      <HeaderWalletPreview value={{ address: "0xce40263c426e4f8a7f7a0fd8b31051fc79fbc2daba326e274f7e42ab9fdde147", sui: "42500000000" }}>
        <DesktopHeader account={null} accountState="loading" buy={null} switchingWallet money={<DesktopMoneySkeleton switching />} />
      </HeaderWalletPreview>
    ),
  },
  {
    id: "phone-header-switching",
    title: "Switching wallets, balance pending",
    frame: "phone",
    height: 60,
    render: () => (
      <HeaderWalletPreview value={{ address: "0xce40263c426e4f8a7f7a0fd8b31051fc79fbc2daba326e274f7e42ab9fdde147" }}>
        <PhoneHeader accountState="loading" homeHref="#home" switchingWallet wallet={null} />
      </HeaderWalletPreview>
    ),
  },
  {
    id: "phone-header-switching-cached",
    title: "Switching wallets, cached amounts withheld",
    frame: "phone",
    height: 60,
    render: () => (
      <HeaderWalletPreview value={{ address: "0xce40263c426e4f8a7f7a0fd8b31051fc79fbc2daba326e274f7e42ab9fdde147", sui: "42500000000" }}>
        <PhoneHeader accountState="loading" homeHref="#home" switchingWallet wallet={null} />
      </HeaderWalletPreview>
    ),
  },
];

export default examples;
