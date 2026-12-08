import { fixtureDetail } from "../../../../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { PreviewSale } from "./preview";

const presaleId = "0xeb9dce118d582bb2ed3e5cb7da316ed0afc6365a5eeb0e20184fb32d3f533944";
const coin = "0x34c1749c40571ae39c8253faf89aa28cb30e18cf7b2823106f327dc6ed8edf1c::nogas::NOGAS";
const clock = Date.parse("2026-11-24T22:32:08Z");
export const metadata = { title: "NOGAS chart replay", robots: { index: false, follow: false } };

export default function Page() {
  const detail = fixtureDetail("kstl");
  const sale = { ...detail.presale, presale_id: presaleId, coin_type: coin, sale_token: coin, venue: "bluefin",
    symbol: "NOGAS", sale_decimals: 9, quote_type: "0x2::sui::SUI", quote_decimals: 9, quote_symbol: "SUI",
    launched_ms: clock - 36 * 3600_000 };
  return <PreviewSale sale={sale} terms={detail.terms} clock={clock} />;
}
