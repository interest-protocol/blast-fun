import type { KitExample } from "./catalog/example.ts";
import styles from "./IconButton.example.module.css";
import { IconButton, IconButtonLink } from "./IconButton.tsx";
import { BellIcon, SlidersIcon, SortIcon, SoundIcon } from "../Icons.tsx";

const examples: KitExample[] = [
  {
    // The phone board's header bell: a link with a 44 px tall tap area, on the header's glass dock.
    id: "iconbutton-bell-phone",
    title: "Bell link, phone header",
    frame: "phone",
    height: 100,
    render: () => (
      <div className={styles.headerEnd}>
        <div className="k-glass k-dock">
          <IconButtonLink
            aria-label="Notifications"
            hit
            href="/notifications"
            size="sm"
          >
            <BellIcon />
          </IconButtonLink>
        </div>
      </div>
    ),
  },
  {
    id: "iconbutton-overlay",
    title: "Circular controls on dark artwork",
    frame: "both",
    height: 100,
    render: () => (
      <div className={styles.overlay}>
        <IconButton size="lg" tone="overlay" aria-label="Sound">
          <SoundIcon />
        </IconButton>
        <IconButtonLink size="lg" tone="overlay" aria-label="Notifications" href="/notifications">
          <BellIcon />
        </IconButtonLink>
      </div>
    ),
  },
  {
    id: "iconbutton-matte-desktop",
    title: "Matte Home toolbar",
    frame: "desktop",
    height: 100,
    render: () => (
      <div className={styles.inline}>
        <IconButtonLink aria-label="Notifications" href="/notifications" tone="matte"><BellIcon /></IconButtonLink>
        <IconButton aria-label="Tabs" title="Tabs" tone="matte"><SortIcon /></IconButton>
        <IconButton aria-label="Filters, on" dot title="Filters" tone="matte"><SlidersIcon /></IconButton>
      </div>
    ),
  },
  {
    id: "iconbutton-raised-desktop",
    title: "Raised, desktop toolbar",
    frame: "desktop",
    height: 100,
    render: () => (
      <div className={styles.inline}>
        <IconButton
          aria-expanded={false}
          aria-haspopup="dialog"
          aria-label="Filters"
          title="Filters"
          tone="raised"
        >
          <SlidersIcon />
        </IconButton>
        <IconButton
          aria-expanded={false}
          aria-haspopup="dialog"
          aria-label="Tabs"
          title="Tabs"
          tone="raised"
        >
          <SortIcon />
        </IconButton>
      </div>
    ),
  },
  {
    id: "iconbutton-face",
    title: "A person's drawn face, beside a presale's creator",
    frame: "both",
    height: 100,
    render: () => (
      <div className={styles.row}>
        <IconButtonLink aria-label="View profile for sam" href="/@sam" size="xs">
          <span aria-hidden="true" className="av s18"><svg viewBox="0 0 24 24"><rect fill="currentColor" height="24" width="24" /></svg></span>
        </IconButtonLink>
      </div>
    ),
  },
  {
    id: "iconbutton-dot",
    title: "Raised with the active-filter dot",
    frame: "desktop",
    height: 100,
    render: () => (
      <div className={styles.row}>
        <IconButton aria-label="Filters, on" dot title="Filters" tone="raised">
          <SlidersIcon />
        </IconButton>
      </div>
    ),
  },
  {
    // The desktop bottom bar's Sound button; its hotkey chip shows on hover or focus.
    id: "iconbutton-muted-hotkey",
    title: "Muted, extra small, with hotkey",
    frame: "desktop",
    height: 100,
    render: () => (
      <div className={styles.row}>
        <IconButton
          aria-keyshortcuts="M"
          aria-label="Sound"
          hotkey={{ key: "M" }}
          size="xs"
          title="Sound"
          tone="muted"
        >
          <SoundIcon />
        </IconButton>
      </div>
    ),
  },
  {
    id: "iconbutton-busy",
    title: "Busy",
    frame: "both",
    height: 100,
    render: () => (
      <div className={styles.row}>
        <IconButton aria-label="Filters" busy tone="raised">
          <SlidersIcon className="k-ico" />
        </IconButton>
      </div>
    ),
  },
];

export default examples;
