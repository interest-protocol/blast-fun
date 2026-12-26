import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import type { KitExample } from "./catalog/example.ts";
import styles from "./AvatarBall.example.module.css";
import { AvatarBall, AvatarStack } from "./AvatarBall.tsx";
import { Tile } from "./Tile.tsx";

/** A small generated picture, inline so the example needs no network. */
const FACE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAACS0lEQVR4nAXBoQ6AIBQAQD6QaCQajUai0UgwEAy4uUHAjQ3DY3OToJsbBE0kk8lkMukd+nDzYv7g9sbiwv2JVcL6wCbgccUw48lhb/Ey4E3i2OEdfVnzZvzJ2jsTV9afmUqZPjITsnHNYM4ml3mbLUO2ySx22Y4+0ryEP6S9ibhIfxKViD6ICWRcCcxkcsRbsgxkkyR2ZEdf3rw5f/L2zsWV92euUq6P3IR8XHOY88nl3ubLkG8yj12+o69o3oI/RXsX4ir6s1Cp0EdhQjGuBczF5Apvi2UoNlnErtjRVzZvyZ+yvUtxlf1ZqlTqozShHNcS5nJypbflMpSbLGNX7uijzUv5Q9ubiov2J1WJ6oOaQMeVwkwnR72ly0A3SWNHd/RVzVvxp2rvSlxVf1YqVfqoTKjGtYK5mlzlbbUM1Sar2FU7+urmrflTt3ctrro/a5VqfdQm1ONaw1xPrva2XoZ6k3Xs6h19rHkZf1h7M3Gx/mQqMX0wE9i4MpjZ5Ji3bBnYJlns2I4+3rycP7y9ubh4f3KVuD64CXxcOcx8ctxbvgx8kzx2fEefaF7BH9HeQlyiP4VKQh/CBDGuAmYxOeGtWAaxSRE7saNPNa/ij2pvJS7Vn0olpQ9lghpXBbOanPJWLYPapIqd2tFnmtfwx7S3EZfpT6OS0YcxwYyrgdlMznhrlsFs0sTO7OiD5gX+QHuDuKA/QSXQB5gA4woww+TAW1gG2CTEDnb0+eb1/PHt7cXl+9Or5PXhTfDj6mH2k/Pe+mXwm/Sx8/sPwggQHzzvwmAAAAAASUVORK5CYII=";

const examples: KitExample[] = [
  {
    // The phone board's live-buy ticker: Rho bought 37.5 SUI of Stone Cut.
    id: "avatar-ticker-phone",
    title: "Phone ticker buyer (xs)",
    frame: "phone",
    height: 140,
    render: () => (
      <div className={styles.phoneTicker}>
        {/* The board's sticky header sits above the ticker; its glass fade covers the ticker's top 20 px. */}
        <header className={clsx("bar", styles.bar)} />
        <a aria-label="Rho bought 37.5 SUI of Stone Cut. Open STONE" className="tk-hit press" href="#stone">
          <span className="tk">
            <span aria-hidden="true" className="tk-in">
              <AvatarBall name="Rho" size="xs" tone="warn" />
              <span className="tk-who">Rho</span>
              <span>bought</span>
              <b className="num tk-amt">+37.5 SUI</b>
              <Tile size="xs" symbol="STONE" tone="cyan" />
              <b>STONE</b>
            </span>
          </span>
        </a>
      </div>
    ),
  },
  {
    // The desktop header's live-buy ticker: Mira bought 37.5 SUI of Stone Cut.
    id: "avatar-ticker-desktop",
    title: "Desktop ticker buyer (buyer tint)",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.deskTicker}>
        <a aria-label="Mira bought 37.5 SUI of Stone Cut. Open STONE" className="tk press" data-fx="" href="#stone">
          <span aria-hidden="true" className="tk-in">
            <AvatarBall name="Mira" place="ticker" tone="buyer-rose" />
            <span className="tk-tx"><b className="tk-who"><span>Mira</span></b> <span>bought</span> <b className="num tk-amt"><span>37.5 SUI</span></b></span>
            <Tile className={kitSlots.tickerCoin} size="xs" symbol="STONE" tone="cyan" />
            <b className="tk-t"><span>STONE</span></b>
          </span>
        </a>
      </div>
    ),
  },
  {
    id: "avatar-sizes",
    title: "Sizes, tints, picture, empty, a picture that fails",
    frame: "both",
    height: 160,
    render: () => (
      <div className={styles.row}>
        <AvatarStack people={[{ name: "Nova" }, { name: "Reed" }, { name: "Ivy" }, { name: "Kai" }]} />
        <AvatarBall name="Nova" size="p" tone="buyer-pink" />
        <AvatarBall name="Reed" size="p" tone="buyer-green" />
        <AvatarBall name="Ivy" size="p" tone="buyer-cyan" />
        <AvatarBall name="Juno" size="xs" tone="buyer-violet" />
        <AvatarBall name="Kai" size="sm" tone="buyer-gold" />
        <AvatarBall name="Sol" tone="violet" />
        <AvatarBall name="Luca" size="xl" tone="neutral" />
        <AvatarBall name="Pixel" size="xl" src={FACE} />
        <AvatarBall empty name="?" size="sm" />
        <AvatarBall name="Ana" place="search" toneKey="0x5ea" />
        <AvatarBall name="Lost" size="sm" src="https://127.0.0.1:9/missing.png" />
        <AvatarBall name="0x9c1e…44fa" size="sm" />
      </div>
    ),
  },
];

export default examples;
