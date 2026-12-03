import type { KitExample } from "./catalog/example.ts";
import {
  FeedbackIcon,
  HistoryIcon,
  InvitesIcon,
  LogOutIcon,
  ProfileIcon,
  SettingsIcon,
  VestingIcon,
} from "./icons-overlay.tsx";
import styles from "./KitPopover.example.module.css";
import { KitMenu, KitMenuItem, KitMenuLinkItem, KitMenuPopup, KitMenuSeparator, KitMenuTrigger } from "./KitPopover.tsx";

const examples: KitExample[] = [
  {
    // The desktop header's account menu, open.
    id: "menu-account",
    title: "Account menu",
    frame: "desktop",
    height: 400,
    render: () => (
      <div className={styles.bar}>
        <div className="am-host">
          <KitMenu defaultOpen>
            <KitMenuTrigger aria-label="Account" className="am-b press">
              <ProfileIcon />
            </KitMenuTrigger>
            <KitMenuPopup aria-label="Account" className="am" id="acct-menu">
              <KitMenuLinkItem href="/profile" icon={<ProfileIcon />}>
                Profile
              </KitMenuLinkItem>
              <KitMenuLinkItem href="/profile" icon={<HistoryIcon />}>
                History
              </KitMenuLinkItem>
              <KitMenuLinkItem href="/invites" icon={<InvitesIcon />}>
                Invites
              </KitMenuLinkItem>
              <KitMenuLinkItem href="/vesting" icon={<VestingIcon />}>
                Vesting
              </KitMenuLinkItem>
              <KitMenuLinkItem href="/settings" icon={<SettingsIcon />}>
                Settings
              </KitMenuLinkItem>
              <KitMenuLinkItem href="/feedback" icon={<FeedbackIcon />}>
                Feedback
              </KitMenuLinkItem>
              <KitMenuSeparator />
              <KitMenuItem className="am-out" icon={<LogOutIcon />}>
                Log out
              </KitMenuItem>
            </KitMenuPopup>
          </KitMenu>
        </div>
      </div>
    ),
  },
];

export default examples;
