import { HeaderWalletSkeleton, HeaderPendingProfile, HeaderWalletFeedback } from "./HeaderAccountSlots.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "profile-wallet-placeholder", title: "Loading wallet", frame: "both", render: () => <HeaderWalletSkeleton /> },
  { id: "profile-avatar-pending", title: "Restoring identity", frame: "both", render: () => <HeaderPendingProfile /> },
  { id: "profile-account-pending", title: "Verifying wallet", frame: "both", render: () => <HeaderWalletFeedback error={false} /> },
  { id: "profile-account-error", title: "Account unavailable", frame: "both", render: () => <HeaderWalletFeedback error /> },
];

export default examples;
