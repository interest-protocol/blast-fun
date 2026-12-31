"use client";

import { DesktopServedBalance } from "./DesktopPortfolio.tsx";

export const ServedBalance = () => <DesktopServedBalance header={{ value: "$252.50", today: { dir: "up", text: "+2%" } }} onOpen={() => {}} tokens={{ SUI: "42.5", USDC: "125" }} />;
