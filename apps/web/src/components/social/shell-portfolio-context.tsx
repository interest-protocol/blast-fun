"use client";

import { createContext, useContext, type ReactNode } from "react";

import { type ShellPortfolio, NO_SHELL_PORTFOLIO } from "./shell-portfolio-context-model";

import { Sales, useSaleQueue } from "./app-home/portfolio/use-portfolio-sales.tsx";

const ShellPortfolioContext = createContext<ShellPortfolio>(NO_SHELL_PORTFOLIO);

export function ShellPortfolioProvider({ value, children }: Readonly<{ value: ShellPortfolio; children: ReactNode }>) {
  const { actions, runner } = useSaleQueue(value.refresh);
  return <ShellPortfolioContext value={value}><Sales value={actions}>{children}{runner}</Sales></ShellPortfolioContext>;
}

/** The shell's `refresh` for the viewer's portfolios. */
export function useShellPortfolioContext(): ShellPortfolio {
  return useContext(ShellPortfolioContext);
}
