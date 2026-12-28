import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import type { KitExample } from "./catalog/example.ts";
import { HistoryIcon, InvitesIcon, LogOutIcon, PencilIcon, SlidersIcon, UserIcon } from "../Icons.tsx";
import { RadioMenuExample } from "./KitPopover.example.client.tsx";
import styles from "./KitPopover.example.module.css";
import { KitMenu, KitMenuItem, KitMenuLinkItem, KitMenuPopup, KitMenuSeparator, KitMenuTrigger, KitPopover, KitPopoverNote, KitPopoverPanel, KitPopoverTrigger } from "./KitPopover.tsx";

const examples: KitExample[] = [
  {
    id: "popover-panel",
    title: "Anchored controls",
    frame: "desktop",
    height: 320,
    render: () => (
      <KitPopover defaultOpen>
        <KitPopoverTrigger>Notifications</KitPopoverTrigger>
        <KitPopoverPanel title="Notifications"><span>No notifications yet</span></KitPopoverPanel>
      </KitPopover>
    ),
  },
  {
    id: "popover-beside",
    title: "Controls beside the trigger",
    frame: "desktop",
    height: 320,
    render: () => (
      <KitPopover defaultOpen>
        <KitPopoverTrigger>Notifications</KitPopoverTrigger>
        <KitPopoverPanel beside title="Notifications"><span>No notifications yet</span></KitPopoverPanel>
      </KitPopover>
    ),
  },
  {
    id: "popover-note",
    title: "Value explanation",
    frame: "both",
    height: 240,
    render: () => (
      <KitPopover defaultOpen>
        <KitPopoverTrigger aria-label="Why is gain unavailable?">$200.00</KitPopoverTrigger>
        <KitPopoverNote>Gain requires a current price and complete cost.</KitPopoverNote>
      </KitPopover>
    ),
  },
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
            <KitMenuTrigger aria-label="Account" className={kitSlots.accountTrigger}>
              <UserIcon />
            </KitMenuTrigger>
            <KitMenuPopup aria-label="Account" className={kitSlots.accountMenu} id="acct-menu">
              <KitMenuLinkItem href="/profile" icon={<UserIcon />}>
                Profile
              </KitMenuLinkItem>
              <KitMenuLinkItem href="/profile" icon={<HistoryIcon />}>
                History
              </KitMenuLinkItem>
              <KitMenuLinkItem href="/invites" icon={<InvitesIcon />}>
                Invites
              </KitMenuLinkItem>
              <KitMenuLinkItem href="/settings" icon={<SlidersIcon />}>
                Settings
              </KitMenuLinkItem>
              <KitMenuLinkItem href="/feedback" icon={<PencilIcon />}>
                Feedback
              </KitMenuLinkItem>
              <KitMenuSeparator />
              <KitMenuItem className={kitSlots.logOut} icon={<LogOutIcon />}>
                Log out
              </KitMenuItem>
            </KitMenuPopup>
          </KitMenu>
        </div>
      </div>
    ),
  },
  { id: "menu-choice", title: "Menu with one row chosen", frame: "desktop", height: 240, render: () => <RadioMenuExample /> },
];

export default examples;
