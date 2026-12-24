import type { KitExample } from "./catalog/example.ts";
import { KitDefs } from "./icons-coin.tsx";
import styles from "./Tile.example.module.css";
import { Tile, TileRing } from "./Tile.tsx";

const examples: KitExample[] = [
  {
    // The phone New lane's first rich row: Paper Moon, 24% along its curve.
    id: "tile-ring-rich",
    title: "Rich row ring, bonding 24% (tier 1)",
    frame: "phone",
    height: 96,
    render: () => (
      <div className={styles.lane}>
        <a className="k-row m lr-rich" href="#moon">
          <TileRing form="rich" progress={24} symbol="MOON" tone="neutral" />
        </a>
      </div>
    ),
  },
  {
    // The phone Graduating lane's first row: Snowball at 99%, the gold ring.
    id: "tile-ring-rich-gold",
    title: "Rich row ring, 99% (tier 4, gold)",
    frame: "phone",
    height: 96,
    render: () => (
      <div className={styles.lane}>
        <KitDefs />
        <a className="k-row m lr-rich" href="#snow">
          <TileRing form="rich" progress={99} symbol="SNOW" tone="violet" />
        </a>
      </div>
    ),
  },
  {
    // Glint at 87%: the pink pulse of tier 3.
    id: "tile-ring-rich-hot",
    title: "Rich row ring, 87% (tier 3, pulse)",
    frame: "phone",
    height: 96,
    render: () => (
      <div className={styles.lane}>
        <a className="k-row m lr-rich" href="#glint">
          <TileRing form="rich" progress={87} symbol="GLINT" tone="warn" />
        </a>
      </div>
    ),
  },
  {
    // The phone Trending list's first row: August, graduated.
    id: "tile-ring-line-graduated",
    title: "List row ring, graduated",
    frame: "phone",
    height: 96,
    render: () => (
      <div className={styles.lane}>
        <a className="k-row m" href="#aug">
          <TileRing form="line" progress="graduated" symbol="AUG" tone="warn" />
        </a>
      </div>
    ),
  },
  {
    id: "tile-ring-line-bonding",
    title: "List row ring, bonding 61.7%",
    frame: "phone",
    height: 96,
    render: () => (
      <div className={styles.lane}>
        <a className="k-row m" href="#pine">
          <TileRing form="line" progress={61.7} symbol="PINE" tone="neutral" />
        </a>
      </div>
    ),
  },
  {
    // The desktop rich row's ring, here around a real logo.
    // The desktop New lane's Radial row: no logo, so the generated art under the letter.
    id: "tile-ring-desktop",
    title: "Desktop rich row ring, generated art, 32%",
    frame: "desktop",
    height: 96,
    render: () => (
      <div className={styles.lane}>
        <div className="k-row lr2">
          <TileRing form="desktop" progress={32} symbol="RAD" />
        </div>
      </div>
    ),
  },
  {
    id: "tile-ring-desktop-logo",
    title: "Desktop rich row ring, logo, 32%",
    frame: "desktop",
    height: 96,
    render: () => (
      <div className={styles.lane}>
        <div className="k-row lr2">
          <TileRing form="desktop" progress={32} src="/blast-ui/coins/v1-helmet.jpg" symbol="HELM" />
        </div>
      </div>
    ),
  },
  {
    id: "tile-ring-no-curve",
    title: "Rich row tile, no curve (no ring)",
    frame: "phone",
    height: 96,
    render: () => (
      <div className={styles.lane}>
        <a className="k-row m lr-rich" href="#planet">
          <TileRing form="rich" progress={null} symbol="PLANET" tone="violet" />
        </a>
      </div>
    ),
  },
  {
    // The phone ticker's coin: Stone Cut.
    id: "tile-xs",
    title: "Extra small (ticker)",
    frame: "phone",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <a className="tk" href="#stone">
          <span className="tk-in">
            <Tile size="xs" symbol="STONE" tone="cyan" />
          </span>
        </a>
      </div>
    ),
  },
  {
    id: "tile-sizes",
    title: "Sizes and tints, letter and logo",
    frame: "both",
    height: 140,
    render: () => (
      <div className={styles.row}>
        <Tile size="xs" symbol="SNOW" tone="violet" />
        <Tile size="sm" symbol="RAD" tone="cyan" />
        <Tile symbol="PICO" tone="warn" />
        <Tile size="lg" symbol="MOON" tone="neutral" />
        <Tile size="xl" symbol="QUILLMASTERDELUXE" toneKey="0x9c1::quill::QUILLMASTERDELUXE" />
        <Tile size="lg" src="/blast-ui/coins/v1-wheels.jpg" symbol="WHEEL" />
        <Tile cut size="lg" src="/blast-ui/coins/v1-manifest.jpg" symbol="MANI" />
      </div>
    ),
  },
  {
    // A logo that fails to load falls back to the tinted letter.
    id: "tile-broken-logo",
    title: "Logo fails, letter shows",
    frame: "both",
    height: 96,
    render: () => (
      <div className={styles.row}>
        <Tile size="lg" src="/blast-ui/coins/missing-logo.png" symbol="LOST" />
      </div>
    ),
  },
];

export default examples;
