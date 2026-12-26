import { keepFieldInView } from "./sheet-field.ts";

/** Follow the visual viewport when a software keyboard leaves the layout viewport unchanged, and keep the field in use in view above it. */
export function bindSheetViewport(scrim: HTMLElement, viewport: VisualViewport): () => void {
  const field = keepFieldInView(scrim);
  let height = 0;
  const update = () => {
    scrim.style.top = `${viewport.offsetTop}px`;
    scrim.style.bottom = "auto";
    scrim.style.height = `${viewport.height}px`;
    scrim.style.setProperty("--sheet-viewport-height", `${viewport.height}px`);
    // A pan alone is the reader's own scroll.
    if (viewport.height !== height) field.show();
    height = viewport.height;
  };
  update();
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  return () => {
    field.release();
    viewport.removeEventListener("resize", update);
    viewport.removeEventListener("scroll", update);
    for (const property of ["top", "bottom", "height", "--sheet-viewport-height"]) scrim.style.removeProperty(property);
  };
}
