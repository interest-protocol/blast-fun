"use client";

import { Fragment, useId, useMemo, useRef, useState, type Ref } from "react";
import { mapPaint, pnlPaint as ink } from "../../artwork-colors.ts";
import { CardCoin, useCardLogo, type CardLogo } from "../../card-coin.tsx";
import { ShareIcon } from "../../Icons.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitWindow, KitWindowPopup } from "../../kit/KitWindow.tsx";
import { QrCode } from "../../QrCode.tsx";
import { CardActions } from "./CardActions.tsx";
import { heldText, keptShare, mediumKey } from "./linked-holders.ts";
import { flowPath, GLOSS, groupLabels, tieShapes } from "./map-drawing.ts";
import { placeHolders, type MapNode } from "./map-placing.ts";
import { SERIES, seriesByCluster } from "./map-series.ts";
import { litWallets, mapCardText, mapFileName, type MapShareModel } from "./map-share-card.ts";
import { coinInfo, drawsTies, keptWallets, shownLinks } from "./map-view.ts";
import { SHARE_FIELD } from "./share-field.ts";
import { useCardFile } from "./use-card-file.ts";
import styles from "./CoinShareCard.module.css";

/** Where the map stands on the card. */
const MAP = { x: 516, y: 24, width: 660, height: 627 } as const;
const SCALE = 6.27;
const DIM = .22;

const toneOf = (hue: string) => mapPaint.tones[hue as keyof typeof mapPaint.tones] ?? mapPaint.tones.rest;

/** One wallet, as the page draws it, in the card's own paints: a picture has no theme to read them from. */
function CardWallet({ node, hue, defs, share, kept, service, dim }: Readonly<{
  node: MapNode; hue: string; defs: string; share: string; kept: number | null; service: boolean; dim: boolean;
}>) {
  const { x, y, r } = node;
  const tone = toneOf(hue);
  const size = Math.min(26, r * SCALE * .62, 1.62 * r * SCALE / (.6 * share.length));
  const line = r * .13;
  const round = 2 * Math.PI * (r - line / 2);
  return <g data-wallet="" transform={`translate(${x} ${y})`} opacity={dim ? DIM : undefined}>
    {hue === "none" || hue === "rest" ? null : <circle r={r * 1.36} fill={`url(#${defs}-${hue}-glow)`} />}
    <circle r={r} fill={mapPaint.well} />
    {service ? <circle r={r} fill={mapPaint.well} stroke={ink.subtle} strokeWidth=".3" strokeDasharray=".8 .6" />
      : <circle r={r} fill={`url(#${defs}-${hue})`} stroke={node.cluster === null ? mapPaint.edge : undefined} strokeWidth=".2" />}
    {node.cluster === null ? null : kept === null ? <circle r={r} fill="none" stroke={tone.line} strokeWidth=".25" /> : <g fill="none" stroke={tone.line} strokeWidth={line}>
      <circle r={r - line / 2} strokeOpacity=".24" />
      <circle r={r - line / 2} transform="rotate(-90)" strokeDasharray={`${round * Math.min(100, kept) / 100} ${round}`} />
    </g>}
    {hue !== SERIES[0] || r < 1.6 ? null : <path d={GLOSS} transform={`scale(${r})`} fill={ink.white} fillOpacity=".62" />}
    {size < 12 ? null : <text y={size * .35 / SCALE} fontSize={size / SCALE} textAnchor="middle" fontWeight="800" letterSpacing="-.02em" fill={node.cluster === null ? ink.label : undefined}>{share}</text>}
  </g>;
}

/** The map alone, on ground lit from the middle. */
function CardMap({ model }: Readonly<{ model: MapShareModel }>) {
  const defs = "m" + useId().replace(/[^\w-]/g, "");
  const { links, units, dev, target, filter } = model;
  const open = target.kind === "wallet" ? target.address : null;
  // The card's own frame, so a picture is the same whatever screen it was made on.
  const { nodes, edges, series, labels } = useMemo(() => {
    const placed = placeHolders(links, 1, null, open);
    const series = seriesByCluster(links);
    return { ...placed, series, labels: groupLabels(links, units, placed.nodes, series, dev) };
  }, [links, units, dev, open]);
  // What the page's filters keep, so the picture shows what its link opens.
  const listed = useMemo(() => shownLinks(links, filter, coinInfo(filter.coin, units, links).decimals, open ?? undefined), [links, units, filter, open]);
  const lit = useMemo(() => litWallets(model) ?? keptWallets(filter, listed), [model, filter, listed]);
  const tieOpen = target.kind === "tie" ? target.key : null;
  // An open tie is drawn alone, as the page opens it.
  const ties = useMemo(() => tieShapes(tieOpen !== null ? listed.ties.filter(tie => mediumKey(tie) === tieOpen) : drawsTies(filter, links) ? listed.ties : [], listed.legs, nodes),
    [links, tieOpen, filter, listed, nodes]);
  const holders = useMemo(() => new Map(links.holders.map(holder => [holder.address, holder])), [links]);
  const hueOf = (cluster: number | null) => cluster === null ? "none" : series.get(cluster) ?? "rest";
  const dimmed = (address: string) => lit !== null && !lit.has(address);
  const hidden = (address: string) => !filter.services && address !== open && Boolean(holders.get(address)?.service);
  const developer = dev === null ? undefined : nodes.find(({ address }) => address === dev && !hidden(address));
  const chosen = open === null ? undefined : nodes.find(({ address }) => address === open);
  return <g transform={`translate(${MAP.x} ${MAP.y})`}>
    <defs>
      <radialGradient id={`${defs}-none`} fx=".34" fy=".26"><stop offset=".6" stopColor={mapPaint.plain.lit} /><stop offset="1" stopColor={mapPaint.plain.deep} /></radialGradient>
      {Object.entries(mapPaint.tones).map(([name, { line, near, mid, far }]) => <Fragment key={name}>
        <radialGradient id={`${defs}-${name}`} fx=".34" fy=".26">
          <stop offset="0" stopColor={line} stopOpacity={near} /><stop offset=".6" stopColor={line} stopOpacity={mid} /><stop offset="1" stopColor={line} stopOpacity={far} />
        </radialGradient>
        <radialGradient id={`${defs}-${name}-glow`}>
          <stop offset=".72" stopColor={line} stopOpacity=".6" /><stop offset=".84" stopColor={line} stopOpacity=".22" /><stop offset="1" stopColor={line} stopOpacity="0" />
        </radialGradient>
      </Fragment>)}
      <radialGradient id={`${defs}-ground`} cx=".5" cy=".45" r=".75"><stop offset="0" stopColor={mapPaint.glow} /><stop offset="1" stopColor={mapPaint.well} /></radialGradient>
    </defs>
    <rect width={MAP.width} height={MAP.height} rx="36" fill={`url(#${defs}-ground)`} stroke={ink.white} strokeOpacity=".08" strokeWidth="2" />
    <g transform={`translate(${(MAP.width - 100 * SCALE) / 2} 0) scale(${SCALE})`}>
      {links.clusters.map(({ id, members }) => {
        const of = nodes.filter(({ cluster }) => cluster === id);
        const [hub] = of;
        const { line } = toneOf(hueOf(id));
        return hub ? <g key={id} opacity={dimmed(members[0]!) ? .03 : .09} fill={line} stroke={line}>
          {of.slice(1).map(node => <line key={node.address} x1={hub.x} y1={hub.y} x2={node.x} y2={node.y} strokeWidth="4.4" strokeLinecap="round" />)}
          {of.map(node => <circle key={node.address} cx={node.x} cy={node.y} r={node.r + 1.5} stroke="none" />)}
        </g> : null;
      })}
      {[...ties.lines].map(([key, { line }]) => <line key={key} data-tie="" {...line} stroke={ink.subtle} strokeWidth=".22" strokeDasharray=".6 .6" strokeOpacity=".7" />)}
      {edges.map(edge => {
        const flow = listed.links.has(edge.key) ? flowPath(edge) : null;
        const { line } = toneOf(hueOf(edge.cluster));
        return flow ? <g key={edge.key} data-payment="" opacity={dimmed(edge.source.address) ? DIM : undefined}>
          <path d={flow.line} fill="none" stroke={line} strokeWidth=".32" strokeLinecap="round" /><path d={flow.head} fill={line} />
        </g> : null;
      })}
      {nodes.map(node => {
        if (hidden(node.address)) return null;
        const holder = holders.get(node.address)!;
        const group = node.cluster === null ? undefined : links.clusters.find(({ id }) => id === node.cluster);
        return <CardWallet key={node.address} node={node} hue={hueOf(node.cluster)} defs={defs} share={heldText(holder.balance, links, units)}
          kept={group ? keptShare(group.soldBps) : null} service={Boolean(holder.service)} dim={dimmed(node.address)} />;
      })}
      {ties.shared.map(({ tie, node }) => <circle key={tie} cx={node.x} cy={node.y} r={node.r} fill={mapPaint.well} stroke={ink.label} strokeWidth=".25" />)}
      {chosen ? <circle data-chosen="" cx={chosen.x} cy={chosen.y} r={chosen.r + .7} fill="none" stroke={ink.white} strokeWidth=".4" /> : null}
      {labels.filter(({ anchor }) => !dimmed(anchor)).map(({ anchor, cluster, share, x, y, below }) => {
        const width = (share.length * 12.5 + 18) / SCALE;
        const top = below ? y + .8 : y - .8 - 4.6;
        return <g key={anchor} transform={`translate(${x} ${top})`}>
          <rect x={-width / 2} width={width} height="4.6" rx="1.2" fill={mapPaint.tag} />
          <text y="3.4" fontSize="3.3" fontWeight="800" textAnchor="middle" fill={toneOf(hueOf(cluster)).line}>{share}</text>
        </g>;
      })}
      {developer ? <g transform={`translate(${developer.x} ${developer.y})`} opacity={dimmed(developer.address) ? DIM : undefined}>
        {developer.cluster === null ? <circle r={developer.r} fill="none" stroke={mapPaint.dev} strokeWidth=".4" /> : null}
        <g transform={`translate(0 ${developer.r + 2})`}>
          <rect x="-4.2" y="-1.9" width="8.4" height="3.8" rx="1" fill={mapPaint.dev} />
          <text y="1" fontSize="2.8" fontWeight="800" textAnchor="middle" fill={ink.canvas}>DEV</text>
        </g>
      </g> : null}
    </g>
  </g>;
}

/** The picture people share: Blast's lockup, the coin, the figure that matters, a code that opens this map, and the map. */
function MapShareArtwork({ model, logo, art }: Readonly<{ model: MapShareModel; logo: CardLogo; art?: Ref<SVGSVGElement> }>) {
  const t = mapCardText(model);
  return <svg ref={art} className={styles.art} xmlns="http://www.w3.org/2000/svg" width="1200" height="675"
    viewBox="0 0 1200 675" fontFamily="Inter, 'Helvetica Neue', Arial, sans-serif" fill={ink.ink} fontWeight="700" role="img" aria-label={t.said}>
    <image href={SHARE_FIELD} width="1200" height="675" />
    <CardMap model={model} />
    <CardCoin logo={logo} type={model.links.coin} symbol={model.units.symbol} />
    <text x="146" y="186" fontSize={t.tickerSize} fontWeight="800">{t.ticker}</text>
    <text x="44" y="266" fontSize="28" fill={ink.subtle}>{t.label}</text>
    <text x="38" y={266 + t.figureSize * .92} fontSize={t.figureSize} letterSpacing="-.04em" fontWeight="900" fontStyle="italic" fill={ink.pink}>{t.figure}</text>
    {t.notes.map((note, i) => <text key={note} x="44" y={424 + i * 34} fontSize="25" fill={ink.label}>{note}</text>)}
    {/* A longer link makes a code too fine for a phone's camera. */}
    {model.url.length <= 213 ? <g transform="translate(50 488)">
      <rect x="-6" y="-6" width="156" height="156" rx="18" fill={ink.white} />
      <QrCode value={model.url} label="Map link" size={144} />
      <text x="172" y="66" fontSize="26">Open this map</text>
      <text x="172" y="100" fontSize="26" fill={ink.pink}>on Blast</text>
    </g> : null}
  </svg>;
}

/** The card as an image, for the catalog and for checks. */
export function MapShareCard({ model }: Readonly<{ model: MapShareModel }>) {
  const logo = useCardLogo(model.links.coin, model.units.iconUrl);
  return <MapShareArtwork model={model} logo={logo} />;
}

/** The open window: the picture, and what to do with it. It is drawn ahead, so Share runs inside the press as Safari requires. */
function MapShareSheet({ model }: Readonly<{ model: MapShareModel }>) {
  const { symbol, iconUrl } = model.units;
  const logo = useCardLogo(model.links.coin, iconUrl);
  const ref = useRef<SVGSVGElement>(null);
  const name = mapFileName(symbol);
  const made = useCardFile(ref, logo.pending ? null : model.url + (logo.png ? "+logo" : ""), name);
  return <>
    <MapShareArtwork model={model} logo={logo} art={ref} />
    <CardActions made={made} target={{ symbol, url: model.url, what: "Map link" }} name={name} />
  </>;
}

/** Shares the map as it stood when pressed: a refresh under an open window does not change the picture. */
export function MapShare({ model }: Readonly<{ model: MapShareModel }>) {
  const [shown, setShown] = useState<MapShareModel | null>(null);
  return <>
    <IconButton tone="matte" aria-label="Share this map" title="Share this map" aria-haspopup="dialog" onClick={() => setShown(model)}><ShareIcon /></IconButton>
    <KitWindow open={shown !== null} onOpenChange={open => { if (!open) setShown(null); }}>
      <KitWindowPopup title={`Share $${model.units.symbol} map`}>{shown ? <MapShareSheet model={shown} /> : null}</KitWindowPopup>
    </KitWindow>
  </>;
}
