import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { QueryClient } from "@tanstack/react-query";

import type { SocialProfileEdit } from "@blast/core/modules/social/contracts/profile-page.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { installTestDom, isOff, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { ProfilePreview } from "./EditProfileSheet";

const { document, window } = installTestDom();
Object.defineProperty(document, "oninput", { value: null, configurable: true });
const motion = recordAnimations();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { EditProfileSheet } = await import("./EditProfileSheet");

const OLD_PHOTO = "https://media.blast.fun/avatars/old.webp";
const NEW_PHOTO = "https://media.blast.fun/avatars/new.webp";
const PREVIEW = "data:image/webp;base64,Zml4dHVyZQ==";
const EDIT: SocialProfileEdit = { display_name: "Kai Moreno", picture: "upload", avatar_url: OLD_PHOTO, source_avatar_url: null, upload_available: true };
const PROFILE = "/api/social/me/profile";
const PICTURE = `${PROFILE}/picture`;
const COVER = PROFILE + "/cover";
const NEW_COVER = "https://media.blast.fun/social-covers/new.webp";
type Failure = "none" | "refused" | "network" | "committed_lost" | "committed_unusable";

function applyWrite(path: string, current: SocialProfileEdit, body: RequestInit["body"]) {
  if (path === COVER) return { ...current, cover_url: NEW_COVER };
  if (path === PICTURE) return { ...current, avatar_url: NEW_PHOTO };
  const { cover, ...update } = JSON.parse(String(body));
  return { ...current, ...update, ...(cover === "none" ? { cover_url: null } : {}) };
}

/** Real editor/query/client orchestration; only HTTP and browser image primitives are simulated. */
async function mount(t: TestContext, { initialOpen = true, autoClose = false, instant = false, profile = EDIT } = {}) {
  const fixture = {
    current: profile,
    readFailure: false,
    /** Holds a read's answer, taken when it was asked, until the test lets it go. */
    reading: null as Promise<void> | null,
    /** The same for a write's answer. */
    writing: null as Promise<void> | null,
    nameFailure: "none" as Failure,
    coverFailure: "none" as Failure,
    imageFailure: "none" as Failure,
    writes: [] as string[],
    owners: [] as (string | null)[],
    published: [] as SocialProfileEdit[],
    previews: [] as ProfilePreview[],
    closes: 0,
  };
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input), "http://localhost").pathname;
    if (init?.method !== "PUT") {
      if (path.startsWith("/api/social/callsigns/")) return Response.json({ available: true, reason: null });
      assert.equal(path, PROFILE);
      if (fixture.readFailure) throw new TypeError("fixture read unavailable");
      const answer = Response.json(fixture.current);
      await fixture.reading;
      return answer;
    }
    fixture.writes.push(path);
    fixture.owners.push(new URL(String(input), "http://localhost").searchParams.get("owner"));
    await fixture.writing;
    const failure = path === COVER ? fixture.coverFailure : path === PICTURE ? fixture.imageFailure : fixture.nameFailure;
    if (failure === "network") throw new TypeError("fixture connection lost");
    if (failure === "refused") return Response.json({ error: { code: path === PICTURE || path === COVER ? "picture_upload_unavailable" : "blocked_term" } }, { status: 422 });
    fixture.current = applyWrite(path, fixture.current, init.body);
    if (failure === "committed_lost") throw new TypeError("fixture response lost after commit");
    if (failure === "committed_unusable") return Response.json({ incomplete: true });
    return Response.json(fixture.current);
  });
  // jsdom does not implement image decoding/canvas. These fixtures exercise selection
  // and orchestration; real decoding/storage remains covered by the route pipeline.
  for (const [name, value] of Object.entries({
    createImageBitmap: async () => ({ width: 128, height: 128, close() {} }),
    FileReader: class {
      result = PREVIEW;
      onload?: () => void;
      readAsDataURL() { this.onload?.(); }
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  t.mock.method(window.HTMLCanvasElement.prototype, "getContext", (() => ({ drawImage() {} })) as unknown as HTMLCanvasElement["getContext"]);
  t.mock.method(window.HTMLCanvasElement.prototype, "toBlob", (callback: BlobCallback) => callback(new Blob(["fixture"], { type: "image/webp" })));

  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container);
  const page = (open: boolean) => (
      <QueryProvider client={queries}><ToastProvider>
        <ButtonBase data-edit-profile="" onClick={() => root.render(page(true))}>Edit profile</ButtonBase>
        <EditProfileSheet api={{ getAccessToken: async () => "fixture-owner-token" }} avatarUrl={OLD_PHOTO} callsign="kaimoreno" onClose={() => {
          fixture.closes++;
          if (autoClose) root.render(page(false));
        }} onSaved={(edit) => fixture.published.push(edit)} open={open} xHandle="kai_x" {...(instant ? {
          onPreview: (preview) => { if (preview) fixture.previews.push(preview); },
          onReopen: () => root.render(page(true)),
        } : {})} />
      </ToastProvider></QueryProvider>
  );
  async function render(open: boolean) {
    await act(async () => root.render(page(open)));
    await act(async () => motion.finishAll());
  }
  t.after(async () => {
    await act(async () => root.unmount());
    queries.clear();
    container.remove();
  });
  await render(initialOpen);
  if (initialOpen) assert.equal(document.querySelector<HTMLInputElement>("#edit-profile-name")!.value, "Kai Moreno");
  return { fixture, queries, render };
}

const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const photo = () => sheet().querySelector(".av.s89 img")!.getAttribute("src");
async function clickSave() {
  const save = [...sheet().querySelectorAll("button")].find((button) => button.textContent.trim() === "Save")!;
  assert.equal(isOff(save), false, "the draft remains recoverable");
  await act(async () => save.click());
}
async function typeName(value: string) {
  const name = sheet().querySelector<HTMLInputElement>("#edit-profile-name")!;
  name.type = "text";
  await act(async () => {
    setInputValue(name, value);
    name.dispatchEvent(testEvent("input", { bubbles: true }));
  });
}
const hideX = () => sheet().querySelector<HTMLElement>('[role="switch"]')!;
const flipHideX = () => act(async () => hideX().click());
async function stagePhoto() {
  await act(async () => {
    const file = sheet().querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(file, "files", { value: [new window.File(["fixture"], "avatar.png", { type: "image/png" })], configurable: true });
    file.dispatchEvent(testEvent("change", { bubbles: true }));
  });
  assert.equal(photo(), PREVIEW);
}
async function stageChanges() {
  await typeName("Kai New");
  await stagePhoto();
}

test("a refused name never uploads the staged photo, and retry saves and reloads both changes", async (t) => {
  const { fixture, render } = await mount(t);
  fixture.nameFailure = "refused";
  await stageChanges();
  await clickSave();
  assert.deepEqual(fixture.writes, [PROFILE]);
  assert.equal(fixture.current.avatar_url, OLD_PHOTO);
  assert.equal(fixture.current.display_name, "Kai Moreno");
  assert.deepEqual(fixture.published, []);
  assert.equal(fixture.closes, 0);
  assert.match(sheet().textContent!, /contains a word that is not allowed/);
  assert.equal(photo(), PREVIEW);
  fixture.nameFailure = "none";
  await clickSave();
  assert.deepEqual(fixture.writes, [PROFILE, PROFILE, PICTURE]);
  assert.equal(fixture.current.avatar_url, NEW_PHOTO);
  assert.equal(fixture.current.display_name, "Kai New");
  assert.equal(fixture.closes, 1);
  await render(false);
  await render(true);
  assert.equal(photo(), NEW_PHOTO);
  assert.equal(sheet().querySelector<HTMLInputElement>("#edit-profile-name")!.value, "Kai New");
});

test("a saved name and refused photo publish partial progress, preserve the old photo, and retain the upload for retry", async (t) => {
  const { fixture, queries } = await mount(t);
  fixture.imageFailure = "refused";
  await stageChanges();
  await clickSave();
  assert.deepEqual(fixture.writes, [PROFILE, PICTURE]);
  assert.equal(fixture.current.avatar_url, OLD_PHOTO);
  assert.equal(fixture.current.display_name, "Kai New");
  assert.deepEqual(fixture.published, [fixture.current]);
  assert.deepEqual(queries.getQueryData(queryKeys.me.profileEdit()), fixture.current);
  assert.equal(fixture.closes, 0);
  assert.match(sheet().textContent!, /Your profile details were saved, but your photo was not saved/);
  assert.doesNotMatch(sheet().textContent!, /Nothing was saved/);
  assert.equal(photo(), PREVIEW, "the draft remains selected, separate from the saved old photo");
  fixture.imageFailure = "none";
  await clickSave();
  assert.deepEqual(fixture.writes, [PROFILE, PICTURE, PICTURE], "an acknowledged name is not submitted again unchanged");
  assert.equal(fixture.current.avatar_url, NEW_PHOTO);
  assert.equal(fixture.published.at(-1)!.avatar_url, NEW_PHOTO);
  assert.equal(fixture.closes, 1);
});

test("after a refused photo, the next save shows the page what is saved by now: X stays hidden", async (t) => {
  const { fixture } = await mount(t, { instant: true });
  fixture.imageFailure = "refused";
  await flipHideX();
  await stagePhoto();
  await clickSave();
  assert.equal(fixture.current.hide_x, true);
  await act(async () => [...sheet().querySelectorAll("button")].find((button) => button.textContent.trim() === "Remove photo")!.click());
  await clickSave();
  assert.deepEqual(fixture.previews.map(({ hide_x, avatar_url }) => ({ hide_x, avatar_url })), [{ hide_x: true, avatar_url: null }]);
});

test("trying Hide my X and turning it back does not overrule a choice made on another device", async (t) => {
  const { fixture, render } = await mount(t);
  await render(false);
  let land = () => {};
  fixture.reading = new Promise(resolve => { land = resolve; });
  fixture.current = { ...EDIT, hide_x: true };
  await render(true);
  await flipHideX();
  await flipHideX();
  assert.equal(hideX().getAttribute("aria-checked"), "false");
  await act(async () => land());
  await waitFor(() => hideX().getAttribute("aria-checked") === "true", "the newer choice shows");
});

test("a failed name request preserves the photo and cancelling discards the unsaved draft", async (t) => {
  const { fixture, render } = await mount(t);
  fixture.nameFailure = "network";
  await stageChanges();
  await clickSave();
  assert.deepEqual(fixture.writes, [PROFILE]);
  assert.equal(fixture.current.avatar_url, OLD_PHOTO);
  assert.deepEqual(fixture.published, []);
  assert.equal(fixture.closes, 0);
  assert.equal(photo(), PREVIEW);
  assert.match(sheet().textContent!, /Your profile update could not be confirmed/);
  assert.doesNotMatch(sheet().textContent!, /Nothing was saved/);
  await act(async () => sheet().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  assert.equal(fixture.closes, 1);
  await render(false);
  await render(true);
  assert.equal(photo(), OLD_PHOTO);
  assert.equal(sheet().querySelector<HTMLInputElement>("#edit-profile-name")!.value, "Kai Moreno");
  assert.deepEqual(fixture.writes, [PROFILE], "cancel and reload send no writes");
});

test("an unconfirmed photo response reports the saved name honestly and cancellation retains acknowledged progress", async (t) => {
  const { fixture, queries, render } = await mount(t);
  fixture.imageFailure = "network";
  await stageChanges();
  await clickSave();
  assert.deepEqual(fixture.writes, [PROFILE, PICTURE]);
  assert.equal(fixture.current.avatar_url, OLD_PHOTO);
  assert.equal(fixture.current.display_name, "Kai New");
  assert.deepEqual(fixture.published, [fixture.current]);
  assert.deepEqual(queries.getQueryData(queryKeys.me.profileEdit()), fixture.current);
  assert.match(sheet().textContent!, /Your profile details were saved, but your photo update could not be confirmed/);
  assert.doesNotMatch(sheet().textContent!, /Nothing was saved/);
  assert.equal(fixture.closes, 0);
  await act(async () => sheet().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  assert.equal(fixture.closes, 1);
  await render(false);
  await render(true);
  assert.equal(photo(), OLD_PHOTO);
  assert.equal(sheet().querySelector<HTMLInputElement>("#edit-profile-name")!.value, "Kai New");
  assert.deepEqual(fixture.writes, [PROFILE, PICTURE], "cancel and reload preserve the saved name without retrying the photo");
});

test("reverting to the original name after partial progress saves that name and the retained photo", async (t) => {
  const { fixture } = await mount(t);
  fixture.imageFailure = "refused";
  await stageChanges();
  await clickSave();
  assert.equal(fixture.current.display_name, "Kai New");
  assert.equal(photo(), PREVIEW);
  await typeName("Kai Moreno");
  fixture.imageFailure = "none";
  await clickSave();
  assert.deepEqual(fixture.writes, [PROFILE, PICTURE, PROFILE, PICTURE]);
  assert.equal(fixture.current.display_name, "Kai Moreno");
  assert.equal(fixture.current.avatar_url, NEW_PHOTO);
  assert.equal(fixture.published.at(-1)!.display_name, "Kai Moreno");
  assert.equal(fixture.closes, 1);
});

for (const [failure, label] of [["committed_lost", "lost"], ["committed_unusable", "unusable"]] as const) {
  test(`a photo-only commit with ${label} response stays unconfirmed and reconciles on reload`, async (t) => {
    const { fixture, queries, render } = await mount(t);
    fixture.imageFailure = failure;
    await stagePhoto();
    await clickSave();
    assert.deepEqual(fixture.writes, [PICTURE]);
    assert.equal(fixture.current.avatar_url, NEW_PHOTO, "the authoritative fixture committed before losing its response");
    assert.equal(fixture.closes, 0);
    assert.deepEqual(fixture.published, [], "an unconfirmed response publishes no successful save");
    assert.equal(photo(), PREVIEW);
    assert.match(sheet().textContent!, /Your photo update could not be confirmed. Check your profile before trying again/);
    assert.doesNotMatch(sheet().textContent!, /Nothing was saved|details were saved/);
    await act(async () => sheet().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
    await render(false);
    await render(true);
    assert.equal(photo(), NEW_PHOTO);
    assert.equal(queries.getQueryData<SocialProfileEdit>(queryKeys.me.profileEdit())!.avatar_url, NEW_PHOTO);
    assert.deepEqual(fixture.writes, [PICTURE], "reload reconciles without another upload");
  });
}

test("changing to another name after partial progress saves the current draft before its retained photo", async (t) => {
  const { fixture } = await mount(t);
  fixture.imageFailure = "refused";
  await stageChanges();
  await clickSave();
  await typeName("Kai Third");
  assert.equal(photo(), PREVIEW);
  fixture.imageFailure = "none";
  await clickSave();
  assert.deepEqual(fixture.writes, [PROFILE, PICTURE, PROFILE, PICTURE]);
  assert.equal(fixture.current.display_name, "Kai Third");
  assert.equal(fixture.current.avatar_url, NEW_PHOTO);
  assert.equal(fixture.closes, 1);
});

test("an explicitly refused photo-only save preserves the old photo and retains its draft for retry", async (t) => {
  const { fixture } = await mount(t);
  fixture.imageFailure = "refused";
  await stagePhoto();
  await clickSave();
  assert.equal(fixture.current.avatar_url, OLD_PHOTO);
  assert.equal(fixture.closes, 0);
  assert.deepEqual(fixture.published, []);
  assert.equal(photo(), PREVIEW);
  assert.match(sheet().textContent!, /Photo uploads are not available right now. Nothing was saved/);
  assert.doesNotMatch(sheet().textContent!, /could not be confirmed/);
  fixture.imageFailure = "none";
  await clickSave();
  assert.deepEqual(fixture.writes, [PICTURE, PICTURE]);
  assert.equal(fixture.current.avatar_url, NEW_PHOTO);
  assert.equal(fixture.closes, 1);
});

test("Escape completes editor dismissal, restores invoker focus, and reopening discards cancelled drafts", async (t) => {
  const { fixture } = await mount(t, { initialOpen: false, autoClose: true });
  const opener = document.querySelector<HTMLButtonElement>("[data-edit-profile]")!;
  opener.focus();
  await act(async () => opener.click());
  await act(async () => motion.finishAll());
  await stageChanges();
  const closingDialog = sheet();
  await act(async () => document.body.dispatchEvent(testEvent("keydown", { key: "Escape" })));
  assert.equal(closingDialog.isConnected, true, "the same Sheet stays mounted until its closing motion finishes");
  assert.equal(closingDialog.parentElement!.hasAttribute("data-closing"), true);
  await act(async () => motion.finishAll());
  assert.equal(fixture.closes, 1);
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(document.activeElement, opener, "normal shared Sheet close returns focus to its invoker");
  await act(async () => opener.click());
  await act(async () => motion.finishAll());
  assert.equal(photo(), OLD_PHOTO);
  assert.equal(sheet().querySelector<HTMLInputElement>("#edit-profile-name")!.value, "Kai Moreno");
  assert.deepEqual(fixture.writes, []);
});

test("close completion clears cancelled name, callsign and photo drafts even when the reopening read fails", async (t) => {
  const { fixture } = await mount(t, { initialOpen: false, autoClose: true, profile: { ...EDIT, callsign: "kaimoreno", callsign_editable: true } });
  const opener = document.querySelector<HTMLButtonElement>("[data-edit-profile]")!;
  opener.focus();
  await act(async () => opener.click());
  await act(async () => motion.finishAll());
  await stageChanges();
  const callsign = sheet().querySelector<HTMLInputElement>("#blast-callsign")!;
  callsign.type = "text";
  await act(async () => {
    setInputValue(callsign, "cancelled_pilot");
    callsign.dispatchEvent(testEvent("input", { bubbles: true }));
    sheet().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click();
  });
  await act(async () => motion.finishAll());
  assert.equal(document.activeElement, opener);
  fixture.readFailure = true;
  await act(async () => opener.click());
  await act(async () => motion.finishAll());
  assert.equal(sheet().querySelector<HTMLInputElement>("#edit-profile-name")!.value, "Kai Moreno");
  assert.equal(sheet().querySelector<HTMLInputElement>("#blast-callsign")!.value, "kaimoreno");
  assert.equal(photo(), OLD_PHOTO);
  assert.deepEqual(fixture.writes, []);
});

test("a rename refused after the sheet was closed stays dropped", async (t) => {
  const { fixture, render } = await mount(t, { autoClose: true, profile: { ...EDIT, callsign: "kaimoreno" } });
  const handle = () => sheet().querySelector<HTMLInputElement>("#blast-callsign")!;
  const answer = Promise.withResolvers<void>();
  fixture.writing = answer.promise;
  fixture.nameFailure = "refused";
  handle().type = "text";
  await act(async () => {
    setInputValue(handle(), "new_pilot");
    handle().dispatchEvent(testEvent("input", { bubbles: true }));
  });
  await waitFor(() => [...sheet().querySelectorAll("button")].some((button) => button.textContent.trim() === "Save" && !isOff(button)), "the handle is free");
  await clickSave();
  await act(async () => sheet().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  await act(async () => motion.finishAll());
  await act(async () => { answer.resolve(); await new Promise(resolve => setTimeout(resolve, 5)); });
  await render(true);
  assert.equal(handle().value, "kaimoreno");
});

test("saving a callsign with reduced motion returns focus and reopens with the acknowledged callsign", async (t) => {
  window.reducedMotion = true;
  t.after(() => { window.reducedMotion = false; });
  const { fixture } = await mount(t, { initialOpen: false, autoClose: true, profile: { ...EDIT, callsign: "kaimoreno", callsign_editable: true } });
  const opener = document.querySelector<HTMLButtonElement>("[data-edit-profile]")!;
  opener.focus();
  await act(async () => opener.click());
  await act(async () => motion.finishAll());
  const callsign = sheet().querySelector<HTMLInputElement>("#blast-callsign")!;
  callsign.type = "text";
  await act(async () => {
    setInputValue(callsign, "new_pilot");
    callsign.dispatchEvent(testEvent("input", { bubbles: true }));
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 460)));
  await clickSave();
  await act(async () => motion.finishAll());
  assert.equal(fixture.current.callsign, "new_pilot");
  assert.equal(fixture.closes, 1);
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(document.activeElement, opener);
  await act(async () => opener.click());
  await act(async () => motion.finishAll());
  assert.equal(sheet().querySelector<HTMLInputElement>("#blast-callsign")!.value, "new_pilot");
  assert.deepEqual(fixture.writes, [PROFILE]);
});

async function stageCover() {
  const file = sheet().querySelectorAll<HTMLInputElement>('input[type="file"]')[1]!;
  await act(async () => {
    Object.defineProperty(file, "files", { value: [new window.File(["fixture"], "wide.png", { type: "image/png" })], configurable: true });
    file.dispatchEvent(testEvent("change", { bubbles: true }));
  });
  assert.match(sheet().textContent!, /Replace cover/);
}

test("a cover stays local until Save and removing it keeps the avatar", async (t) => {
  const { fixture, render } = await mount(t, { profile: { ...EDIT, cover_url: null } });
  assert.match(sheet().textContent!, /Add cover/);
  await stageCover();
  assert.deepEqual(fixture.writes, []);
  await render(false);
  await render(true);
  assert.match(sheet().textContent!, /Add cover/);
  await stageCover();
  await clickSave();
  assert.deepEqual(fixture.writes, [COVER]);
  assert.equal(fixture.published.at(-1)?.cover_url, NEW_COVER);
  await render(false);
  await render(true);
  await act(async () => sheet().querySelector<HTMLButtonElement>('[aria-label="Remove cover"]')!.click());
  await clickSave();
  assert.deepEqual(fixture.writes, [COVER, PROFILE]);
  assert.equal(fixture.published.at(-1)?.cover_url, null);
  assert.equal(fixture.current.avatar_url, OLD_PHOTO);
});

test("retrying a failed replacement only resends the cover after an acknowledged avatar", async (t) => {
  const { fixture } = await mount(t, { profile: { ...EDIT, cover_url: OLD_PHOTO } });
  await stageChanges();
  await stageCover();
  fixture.coverFailure = "refused";
  await clickSave();
  assert.deepEqual(fixture.writes, [PROFILE, PICTURE, COVER]);
  assert.equal(fixture.published.at(-1)?.avatar_url, NEW_PHOTO);
  assert.equal(fixture.published.at(-1)?.cover_url, OLD_PHOTO);
  assert.match(sheet().textContent!, /your cover was not saved/);
  fixture.coverFailure = "none";
  await clickSave();
  assert.deepEqual(fixture.writes, [PROFILE, PICTURE, COVER, COVER]);
  assert.equal(fixture.published.at(-1)?.cover_url, NEW_COVER);
});

test("a confirmed rename defers navigation through a failed cover upload and retry targets the new name", async (t) => {
  const { fixture } = await mount(t, { profile: { ...EDIT, callsign: "kaimoreno", callsign_editable: true, cover_url: null } });
  const callsign = sheet().querySelector<HTMLInputElement>("#blast-callsign")!;
  callsign.type = "text";
  await act(async () => {
    setInputValue(callsign, "new_pilot");
    callsign.dispatchEvent(testEvent("input", { bubbles: true }));
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 460)));
  await stageCover();
  fixture.coverFailure = "refused";
  await clickSave();
  assert.equal(fixture.current.callsign, "new_pilot");
  assert.equal(fixture.published.length, 0);
  assert.equal(fixture.closes, 0);
  fixture.coverFailure = "none";
  await clickSave();
  assert.deepEqual(fixture.writes, [PROFILE, COVER, COVER]);
  assert.deepEqual(fixture.owners, ["kaimoreno", "new_pilot", "new_pilot"]);
  assert.equal(fixture.published.at(-1)?.cover_url, NEW_COVER);
});

test("a slow read neither clears what was typed while it ran nor lands on top of a save", async (t) => {
  const { fixture, queries, render } = await mount(t, { autoClose: true });
  const settle = (release: () => void) => act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 5)); });
  const shownName = () => sheet().querySelector<HTMLInputElement>("#edit-profile-name")!.value;
  async function reopen() {
    await render(false);
    const slow = Promise.withResolvers<void>();
    fixture.reading = slow.promise;
    await render(true);
    return slow.resolve;
  }
  fixture.current = { ...EDIT, bio: "Written on another device." };
  const first = await reopen();
  await typeName("Kai New");
  await settle(first);
  assert.equal(shownName(), "Kai New");
  assert.equal(sheet().querySelector<HTMLTextAreaElement>("#edit-profile-bio")!.value, "Written on another device.");

  const second = await reopen();
  await typeName("Kai Newest");
  await clickSave();
  await settle(second);
  await act(async () => motion.finishAll());
  assert.equal(queries.getQueryData<SocialProfileEdit>(queryKeys.me.profileEdit())?.display_name, "Kai Newest");
  fixture.readFailure = true;
  await render(true);
  assert.equal(shownName(), "Kai Newest");
});
