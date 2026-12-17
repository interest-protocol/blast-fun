/**
 * Home's search panel block (`sr-pop`). Pure: view models in, callbacks out. The wiring and the
 * mount a screen uses live in `social/app-home/search` (`HomeSearch`).
 */
export { SEARCH_TOPICS, SEARCH_TOPIC_LABEL } from "./search-topics.ts";
export {
  SearchPanel,
  searchOptionId,
  type SearchPanelGroup,
  type SearchPanelProps,
  type SearchPanelRow,
  type SearchRowFace,
  type SearchTopic,
} from "./SearchPanel.tsx";
export { HotCoins, type HotCoinCard, type HotCoinsProps } from "./HotCoins.tsx";

