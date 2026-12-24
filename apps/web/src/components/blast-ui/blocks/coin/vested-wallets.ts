"use client";
import { createContext } from "react";

export const VestedWallets = createContext<ReadonlySet<string>>(new Set());
