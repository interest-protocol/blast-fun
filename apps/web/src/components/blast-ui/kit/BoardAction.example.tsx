import type { KitExample } from "./catalog/example.ts";
import { BoardAction } from "./BoardAction.tsx";

const examples: KitExample[] = [
  { id: "board-post-open", title: "Post open", frame: "both", render: () => (<BoardAction surface="postOpen">Post</BoardAction>) },
  { id: "board-post-reply", title: "Post reply", frame: "both", render: () => (<BoardAction surface="postReply">Reply</BoardAction>) },
  { id: "board-post-share", title: "Post share", frame: "both", render: () => (<BoardAction surface="postShare">Share</BoardAction>) },
  { id: "board-phone-post-open", title: "Phone post open", frame: "both", render: () => (<BoardAction surface="phonePostOpen">Post</BoardAction>) },
  { id: "board-phone-post-action", title: "Phone post action", frame: "both", render: () => (<BoardAction surface="phonePostAction">Reply</BoardAction>) },
  { id: "board-phone-post-rocket", title: "Phone post rocket", frame: "both", render: () => (<BoardAction surface="phonePostRocket">Rocket</BoardAction>) },
  { id: "board-call", title: "Call", frame: "both", render: () => (<BoardAction surface="call">Trade</BoardAction>) },
  { id: "board-new-posts", title: "New posts", frame: "both", render: () => (<BoardAction surface="newPosts">New posts</BoardAction>) },
  { id: "board-wallet-chain", title: "Wallet chain", frame: "both", render: () => (<BoardAction surface="walletChain">Sui</BoardAction>) },
  { id: "board-wallet-choice", title: "Wallet choice", frame: "both", render: () => (<BoardAction surface="walletChoice">Wallet</BoardAction>) },
  { id: "board-wallet-link", title: "Wallet link", frame: "both", render: () => (<BoardAction surface="walletLink">Connect</BoardAction>) },
  { id: "board-wallet-details", title: "Wallet details", frame: "both", render: () => (<BoardAction surface="walletDetails">Details</BoardAction>) },
  { id: "board-wallet-recent", title: "Wallet recent", frame: "both", render: () => (<BoardAction surface="walletRecent">Recent</BoardAction>) },
  { id: "board-swap-pick", title: "Swap pick", frame: "both", render: () => (<BoardAction surface="swapPick">Select</BoardAction>) },
  { id: "board-swap-row", title: "Swap row", frame: "both", render: () => (<BoardAction surface="swapRow">SUI</BoardAction>) },
  { id: "board-search-shortcut", title: "Search shortcut", frame: "both", render: () => (<BoardAction surface="searchShortcut">Search</BoardAction>) },
  { id: "board-navigation", title: "Navigation", frame: "both", render: () => (<BoardAction surface="navigation">Home</BoardAction>) },
  { id: "board-tab", title: "Tab", frame: "both", render: () => (<BoardAction surface="tab">Activity</BoardAction>) },
  { id: "board-profile-tab", title: "Profile tab", frame: "both", render: () => (<BoardAction surface="profileTab">Holdings</BoardAction>) },
  { id: "board-open-tab", title: "Open tab", frame: "both", render: () => (<BoardAction surface="openTab">Open</BoardAction>) },
  { id: "board-account", title: "Account", frame: "both", render: () => (<BoardAction surface="account">Profile</BoardAction>) },
  { id: "board-balance", title: "Balance", frame: "both", render: () => (<BoardAction surface="balance">2 SUI</BoardAction>) },
  { id: "board-hot-coin", title: "Hot coin", frame: "both", render: () => (<BoardAction surface="hotCoin">PICO</BoardAction>) },
  { id: "board-first-buy", title: "First buy", frame: "both", render: () => (<BoardAction surface="firstBuy">First buy</BoardAction>) },
];

export default examples;
