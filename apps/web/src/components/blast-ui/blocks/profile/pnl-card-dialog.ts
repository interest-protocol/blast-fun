"use client";

import { createContext, type ReactNode } from "react";
import type { PnlCard } from "./pnl-card.ts";

export const PnlCardDialog = createContext<((props: { card: PnlCard; onClose: () => void }) => ReactNode) | null>(null);
