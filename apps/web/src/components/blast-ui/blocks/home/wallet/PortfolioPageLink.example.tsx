import type { KitExample } from "../../../kit/catalog/example.ts";
import { PortfolioPageLink } from "./PortfolioPageLink.tsx";

const examples: KitExample[] = [
  { id: "portfolio-page-link", title: "From the quick portfolio to its page", frame: "both", render: () => <PortfolioPageLink onFollow={() => undefined} /> },
];

export default examples;
