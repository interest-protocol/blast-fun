"use client";
import { useId } from "react";
import { pnlPaint as ink } from "../../artwork-colors.ts";
import { CardCoin, useCardLogo, type CardLogo } from "../../card-coin.tsx";
import { QrCode } from "../../QrCode.tsx";
import { BAR, CHIP } from "./coin-share-card.ts";
import { CHECKS, FACTS, riskCardText, type CoinRiskModel } from "./coin-risk-card.ts";
import { SHARE_FIELD } from "./share-field.ts";
import styles from "./CoinShareCard.module.css";

function SupplyBar({ bar, top10 }: Readonly<{ bar: NonNullable<ReturnType<typeof riskCardText>["bar"]>; top10: string }>) {
  const clip = useId();
  return <g>
    <text x={BAR.x} y={BAR.y - 20} fontSize="28" fill={ink.subtle}>Supply held</text>
    <defs><clipPath id={clip}><rect x={BAR.x} y={BAR.y} width={BAR.width} height={BAR.height} rx={BAR.height / 2} /></clipPath></defs>
    <g clipPath={`url(#${clip})`}>
      <rect x={BAR.x} y={BAR.y} width={BAR.width} height={BAR.height} fill={ink.tile} />
      <rect x={BAR.x} y={BAR.y} width={bar.filled} height={BAR.height} fill={bar.fill} />
    </g>
    <text x={BAR.x} y={BAR.y + 52} fontSize="26" fill={ink.label}>Top 10 {top10}</text>
    <text x={BAR.x + BAR.width} y={BAR.y + 52} textAnchor="end" fontSize="26" fill={ink.label}>{bar.rest}</text>
  </g>;
}

/**
 * The risk card: Blast's lockup and helmet field, the coin, the verdict, the ten largest wallets'
 * share as the headline and as a bar of the supply, the other checks under it, the page's holders,
 * market cap, liquidity and burn beside it, and a QR to the coin.
 */
export function CoinRiskCard({ model, logo, art }: Readonly<{ model: CoinRiskModel; logo?: CardLogo; art?: React.Ref<SVGSVGElement> }>) {
  // The share sheet passes the logo it already reads; on its own the card reads it.
  const own = useCardLogo(model.coinType, model.iconUrl, logo === undefined);
  const mark = logo ?? own;
  const t = riskCardText(model);
  return <svg ref={art} className={styles.art} xmlns="http://www.w3.org/2000/svg" width="1200" height="675"
    viewBox="0 0 1200 675" fontFamily="Inter, 'Helvetica Neue', Arial, sans-serif" fill={ink.ink} fontWeight="700" role="img" aria-label={t.label}>
    <image href={SHARE_FIELD} width="1200" height="675" />
    {t.verdict && <g transform={`translate(${t.verdict.x} ${CHIP.y})`}>
      <rect width={t.verdict.width} height={CHIP.height} rx={CHIP.height / 2} fill={ink.tile} stroke={ink.white} strokeOpacity=".1" strokeWidth="2" />
      <circle cx={CHIP.pad + CHIP.mark / 2} cy={CHIP.height / 2} r="8" fill={t.verdict.tint} />
      <text x={CHIP.pad + CHIP.mark + CHIP.gap} y={CHIP.height / 2 + CHIP.size * .36} fontSize={CHIP.size} fontWeight="800">{t.verdict.text}</text>
    </g>}
    <CardCoin logo={mark} type={model.coinType} symbol={model.symbol} />
    <text x="146" y={t.name ? 165 : 183} fontSize={t.tickerSize} fontWeight="800">
      {t.ticker}{model.quote && <tspan fill={ink.subtle}> / {model.quote}</tspan>}
    </text>
    {t.name && <text x="146" y="205" fontSize={t.nameSize} fill={ink.subtle}>{t.name}</text>}
    <text x="44" y="262" fontSize="30" fill={ink.subtle}>{t.headlineLabel}</text>
    <text x="36" y="384" fontSize={t.headlineSize} letterSpacing="-.04em" fontWeight="900" fontStyle="italic" fill={t.headlineFill}>{t.headline}</text>
    {t.facts.map(fact => <g key={fact.label}>
      <text x={fact.x} y={fact.labelY} fontSize={FACTS.labelSize} fill={ink.subtle}>{fact.label}</text>
      <text x={fact.x} y={fact.valueY} fontSize={fact.size} fontWeight="800">{fact.value}</text>
    </g>)}
    {t.bar && model.top10 && <SupplyBar bar={t.bar} top10={model.top10.text} />}
    {t.checks.map(check => <g key={check.label}>
      <text x={check.x} y={CHECKS.label} fontSize={CHECKS.labelSize} fill={ink.subtle}>{check.label}</text>
      <text x={check.x} y={CHECKS.value} fontSize={check.size} fontWeight="800" fill={check.fill}>{check.value}</text>
    </g>)}
    {model.url.length <= 213 && <g transform="translate(961 418)">
      <rect x="-7" y="-7" width="209" height="209" rx="22" fill={ink.white} />
      <QrCode value={model.url} label="Coin link" size={195} />
      <text x="97.5" y="228" textAnchor="middle" fill={ink.label} fontSize="23">Trade on Blast</text>
    </g>}
  </svg>;
}
