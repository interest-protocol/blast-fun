import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CopyButtonExample, CopyGlyphExample } from "./CopyButton.example.client.tsx";

const examples: KitExample[] = [
  { id: "copy-button", title: "Copy buttons: address, link and chip", frame: "both", render: () => <CopyButtonExample /> },
  { id: "copy-glyph", title: "Copy glyph before and after, with its status", frame: "both", render: () => <CopyGlyphExample /> },
];

export default examples;
