import { createHash } from "node:crypto";

import { cloudflareSearchConfig, DOCS_ORIGIN } from "../src/modules/agent-search/config.ts";
import { AGENT_SEARCH_GUIDES } from "../src/modules/agent-search/guides.ts";

const command = process.argv[2];
if (process.argv.length > 3 || (command !== undefined && command !== "--upload")) {
  throw new Error("Run without arguments to check the corpus, or pass --upload.");
}

const cloudflare = cloudflareSearchConfig(process.env);
if (command === "--upload" && !cloudflare) {
  throw new Error("Set the Blast agent search account, instance, and token before uploading.");
}

const source = await fetch(`${DOCS_ORIGIN}/llms-full.txt`, {
  redirect: "error",
  signal: AbortSignal.timeout(15_000),
});
if (!source.ok) {
  throw new Error(`Blast docs returned HTTP ${source.status}.`);
}

// shortcut: the export's document H1s are unique today. Use per-page Markdown if titles collide.
const markdown = await source.text();
const headings = [...markdown.matchAll(/^# (.+)$|^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm)]
  .filter((match) => match[1] !== undefined);
const guides = Object.entries(AGENT_SEARCH_GUIDES).map(([slug, guide]) => {
  const matching = headings.filter((heading) => heading[1] === guide.title);
  const heading = matching[0];
  if (matching.length !== 1 || !heading) {
    throw new Error(`Expected exactly one copy of the published guide "${guide.title}".`);
  }
  const next = headings[headings.indexOf(heading) + 1];
  const content = markdown.slice(heading.index, next?.index).trim();
  if (content.length < 120) {
    throw new Error(`Published guide "${guide.title}" is incomplete.`);
  }

  const fingerprint = createHash("sha256").update(content).digest("hex").slice(0, 16);
  return { filename: `${slug}-${fingerprint}.md`, content };
});

for (const { filename, content } of guides) {
  if (command !== "--upload" || !cloudflare) {
    console.log(`Ready: ${filename}`);
    continue;
  }

  const form = new FormData();
  form.set("file", new Blob([content], { type: "text/markdown" }), filename);
  const response = await fetch(`${cloudflare.instanceUrl}/items`, {
    method: "POST",
    headers: { Authorization: cloudflare.authorization },
    body: form,
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });

  if (response.status === 409) {
    const conflict: { errors?: { code?: unknown }[] } = await response.json();
    if (conflict.errors?.some(({ code }) => code === 7042)) {
      console.log(`Already uploaded: ${filename}`);
      continue;
    }
  }
  if (!response.ok) {
    throw new Error(`Upload failed for ${filename} (HTTP ${response.status}).`);
  }

  console.log(`Uploaded: ${filename}`);
}
