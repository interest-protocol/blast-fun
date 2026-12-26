import { AirdropTool } from "./AirdropTool.tsx";
import { webConfig } from "#web/lib/server-config.ts";

export const metadata = { title: { absolute: "Airdrop · Blast" } };

export default function AirdropPage() {
  return <AirdropTool concurrency={webConfig().airdropConcurrency} />;
}
