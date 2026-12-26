/** Why the press is blocked, one line each; shared by the page and its examples. */
export const AGENT_SIGN_REASONS = {
  checking: "Checking Sui.",
  wallet: "Waiting for your wallet.",
  noWallet: "No active wallet. Pick one in the account menu.",
  privy: "Use your Blast wallet here. Other wallets can’t sign for the AI wallet yet.",
  read: "Couldn’t check your wallet and Sui.",
  aiRead: "Couldn’t check your AI wallet.",
  noAi: "This account has no AI wallet.",
  account: "This link is for another Blast account.",
  stale: "This link has expired. Ask the agent again.",
  vault: "This vault isn’t owned by the AI wallet.",
  alias: "Your active wallet can’t sign for this AI wallet.",
} as const;
