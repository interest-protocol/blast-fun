import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { ProjectLinks } from "./ProjectLinks";

test("project icons contain only stored HTTPS website and valid social destinations", () => {
  assert.equal(renderToStaticMarkup(<ProjectLinks metadata={null} />), "");
  assert.equal(renderToStaticMarkup(<ProjectLinks metadata={{ site: "javascript:alert(1)", x_handle: "bad/path", telegram: "bad?query" }} />), "");
  const dom = new JSDOM(renderToStaticMarkup(<ProjectLinks metadata={{ site: "https://example.com", x_handle: "example", telegram: "example" }} />));
  assert.deepEqual([...dom.window.document.querySelectorAll('a')].map(a => a.href), ['https://example.com/', 'https://x.com/example', 'https://t.me/example']);
  assert.ok([...dom.window.document.querySelectorAll('a')].every(a => a.rel.includes('noopener') && a.ariaLabel?.includes('new tab')));
  dom.window.close();
});
