import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { BlastUiRoot } from "#web/components/blast-ui/BlastUiRoot.tsx";
import { webConfig } from "#web/lib/server-config.ts";
import { MotionLab } from "./MotionLab.dev";

export default async function Page() {
  await connection();
  if (!webConfig().catalog) notFound();
  return <BlastUiRoot nonce={(await headers()).get("x-nonce")}><MotionLab /></BlastUiRoot>;
}
