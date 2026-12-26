"use client";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { isEnterSubmit } from "#web/lib/ime-enter.ts";
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";

import { Sheet, SheetClose, SheetCta, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { FieldInput } from "#web/components/blast-ui/kit/Field.tsx";
import { MainAction, type ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { FileField, TextArea } from "#web/components/blast-ui/kit/FormFields.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { UploadIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { PROFILE_PICTURE_MAX_BYTES, type SocialProfileEdit, type SocialProfileEditRequest } from "@blast/core/web/contracts/profile-page.ts";
import { PROFILE_LINK_KINDS, PROFILE_LINKS, type ProfileLinkKind } from "@blast/core/web/contracts/profile-links.ts";
import { normalizeProfileBio, PROFILE_BIO_MAX } from "@blast/core/web/contracts/profiles.ts";

import { profileEditQuery } from "../queries";
import { CallsignField } from "../onboarding/CallsignField";
import { useCallsignInput } from "../onboarding/use-callsign-input";
import type { ApiResult, SocialApiOptions } from "#web/components/social/social-api.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { ProfileCoverEditor } from "#web/components/blast-ui/blocks/profile/ProfileCover.tsx";
import { ProfileLinkIcon } from "#web/components/blast-ui/blocks/profile/ProfileLinks.tsx";
import { Avatar } from "./parts";
import { EDIT_PROFILE_BUTTON, editRefusalMessage, linkChanges, linksAfter, nameCheck, normalizeDisplayName, preparePicture, type NameCheck, type PictureChange, type ProfileEditField } from "./edit-profile";
import { saveProfileEdit, uploadProfileCover, uploadProfilePicture } from "./profile-client";

/** A small image as a `data:` URL, or null when it cannot be read. */
function dataUrlOf(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

/** The details a save shows on the page before the server answers. */
export type ProfilePreview = Pick<SocialProfileEdit, "display_name" | "bio" | "links" | "avatar_url" | "hide_x">;

type CoverChange = Extract<PictureChange, { kind: "upload" | "none" }>;
type StagedImage = Extract<PictureChange, { kind: "upload" }>;

async function stageImage(file: File, kind: "picture" | "cover"): Promise<StagedImage | string> {
  const unreadable = "This image could not be read. Try another one.";
  try {
    const prepared = await preparePicture(file, PROFILE_PICTURE_MAX_BYTES, kind);
    if (!prepared.ok) return prepared.message;
    const preview = await dataUrlOf(prepared.blob);
    return preview ? { kind: "upload", blob: prepared.blob, preview } : unreadable;
  } catch {
    return unreadable;
  }
}

function coverView(edit: SocialProfileEdit | null, cover: CoverChange | undefined, coverUrl: string | null | undefined) {
  // The row holds its place while the profile loads, so the fields under it stay put.
  if (!edit) return coverUrl === undefined ? null : { url: coverUrl, removal: undefined };
  if (edit.cover_url === undefined || (!edit.upload_available && !edit.cover_url)) return null;
  const url = cover?.kind === "upload" ? cover.preview : cover ? null : edit.cover_url;
  const removal: CoverChange | undefined = edit.cover_url ? { kind: "none" } : undefined;
  return { url, removal };
}

export type ProfileEditDraft = Readonly<{ name: string | null; picture: PictureChange; cover?: CoverChange; callsign?: string; hideX?: boolean; bio?: string; links?: Partial<Record<ProfileLinkKind, string>> }>;
type ProfileEditSaveResult = string | Readonly<{ message: string; saved: SocialProfileEdit; failed: "photo" | "cover" }> | null;
const noToken = async () => null;
const SITES = new Intl.ListFormat("en");

/**
 * "Edit profile" (OA-14; OA-44 rebuilt it on the gate's sheet,
 * `blast-trading-home-oa43.html` `openEditProfile`): the own profile's sheet
 * for the picture and profile details (Settings has no profile
 * fields). The avatar is the upload control, with the gate's upload badge
 * (when a picture store is configured). OA-13's two other picture choices stay,
 * as quiet small buttons under the "Profile picture" text (the gate's own way to
 * act on a picture: the Create sheet's "Cover image" row): switch back to the
 * account's X or Mission Control picture (when it has one: a wallet-only account
 * has none), or remove it (the generated avatar). Changes are staged and saved
 * together; `onSave` answers an error with any acknowledged progress, or null when saved.
 */
function pictureView(edit: SocialProfileEdit | null, picture: PictureChange, avatarUrl: string | null) {
  let preview = edit ? edit.avatar_url : avatarUrl;
  switch (picture.kind) {
    case "upload": preview = picture.preview; break;
    case "source": preview = edit?.source_avatar_url ?? null; break;
    case "none": preview = null; break;
  }
  const shownChoice = picture.kind === "keep" ? edit?.picture ?? "source" : picture.kind;
  return {
    preview,
    canUpload: edit?.upload_available === true,
    canUseSource: Boolean(edit?.source_avatar_url) && shownChoice !== "source",
    canRemove: edit !== null && shownChoice !== "none" && preview !== null,
  };
}

/** The field the sheet opens on. The bio and the links are below the fold on a phone, so they are brought up. */
function broughtUp(input: HTMLElement | null, field: ProfileEditField): HTMLElement | null {
  if (field !== "name") input?.scrollIntoView({ block: "center" });
  return input;
}

function useInitialReadyFocus(open: boolean, initial: SocialProfileEdit | null, field: ProfileEditField) {
  const nameInput = useRef<HTMLInputElement>(null);
  const bioInput = useRef<HTMLTextAreaElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const opensOn = { name: nameInput, bio: bioInput, links: linkInput }[field];
  // Once the account's values arrive, the field takes focus (it was disabled while loading).
  useEffect(() => {
    if (!open || !initial) return;
    const input = opensOn.current;
    if (input && (document.activeElement === null || document.activeElement === document.body || document.activeElement.getAttribute("role") === "dialog")) {
      broughtUp(input, field)?.focus({ preventScroll: true });
    }
  }, [open, initial, opensOn, field]);
  return { nameInput, bioInput, linkInput, initialFocus: () => broughtUp(opensOn.current, field) };
}

const goTo = (id: string) => () => document.getElementById(id)?.focus();

/** What the handle still needs, in the button's words. Whether it is free is checked as it is typed. */
function callsignBlock({ check, value, onChange }: ReturnType<typeof useCallsignInput>): ActionBlock | null {
  const field = { goTo: goTo("blast-callsign") };
  switch (check.status) {
    case "available":
    case "checking":
      return null;
    case "empty":
      return { reason: "Enter a handle", ...field };
    case "unchecked":
      return { reason: "Couldn’t check the handle. Try again", fix: () => onChange(value) };
    case "invalid":
      return { reason: "Check the handle", tone: "wrong", ...field };
    default:
      return { reason: "Choose another handle", tone: "wrong", ...field };
  }
}

/** The first field down the sheet that cannot be saved, then a draft that changes nothing. */
function draftBlock({ name, callsign, badBio, badLinks, changed }: Readonly<{
  name: ReturnType<typeof nameCheck>;
  callsign: ReturnType<typeof useCallsignInput>;
  badBio: boolean;
  badLinks: readonly ProfileLinkKind[];
  changed: boolean;
}>): ActionBlock | null {
  if (name.action) return { reason: name.action, tone: name.length > 0 ? "wrong" : "fill", goTo: goTo("edit-profile-name") };
  const badCallsign = callsignBlock(callsign);
  if (badCallsign) return badCallsign;
  if (badBio) return { reason: "Shorten your bio", tone: "wrong", goTo: goTo("edit-profile-bio") };
  const [badLink] = badLinks;
  if (badLink) return { reason: `Check the ${PROFILE_LINKS[badLink].label} link`, tone: "wrong", goTo: goTo("edit-profile-" + badLink) };
  return changed ? null : { reason: "No changes yet" };
}

/** Why there is nothing to edit yet. */
function loadBlock(loadError: string | null, onReload: (() => void) | undefined): ActionBlock | null {
  if (!loadError) return null;
  return onReload ? { reason: "Your profile didn’t load. Try again", fix: onReload } : { reason: "Your profile can’t be edited here", tone: "wrong" };
}

const UNCHANGED_NAME: NameCheck = { state: "ok", length: 0, message: "" };

function profileDraftChecks(edit: SocialProfileEdit | null, { name, bio, links }: ReturnType<typeof profileText>, hideXChoice: boolean | undefined, callsignInput: ReturnType<typeof useCallsignInput>) {
  const savedName = edit?.display_name ?? "";
  const nameChanged = edit !== null && name !== savedName && normalizeDisplayName(name) !== savedName;
  // An account may have no name yet, so only a name being changed has to be one that can be saved.
  const check = nameChanged ? nameCheck(name) : UNCHANGED_NAME;
  const callsignChanged = edit !== null && callsignInput.changed;
  const bioLength = [...bio].length;
  const badBio = bioLength > PROFILE_BIO_MAX;
  const bioChanged = normalizeProfileBio(bio) !== (edit?.bio ?? "");
  const bad = edit !== null && check.state === "bad";
  const nameMessage = edit ? check.message : "";
  const { bad: badLinks, changes: newLinks } = linkChanges(links, edit?.links);
  const savedHideX = edit?.hide_x ?? false;
  const hideX = hideXChoice ?? savedHideX;
  const hideXChanged = hideX !== savedHideX;
  const detailsChanged = nameChanged || callsignChanged || hideXChanged || bioChanged || newLinks !== undefined;
  return { nameChanged, callsignChanged, hideX, hideXChanged, savedHideX, bioChanged, newLinks, detailsChanged, bioLength, badBio, badLinks, bad, nameMessage, check };
}

type TextField = "name" | "bio" | ProfileLinkKind;

/** What the fields show: what was typed, over the saved profile. */
function profileText(edit: SocialProfileEdit | null, typed: Partial<Record<TextField, string>>) {
  const links = Object.fromEntries(PROFILE_LINK_KINDS.map(kind => [kind, typed[kind] ?? edit?.links?.[kind] ?? ""])) as Record<ProfileLinkKind, string>;
  return { name: typed.name ?? edit?.display_name ?? "", bio: typed.bio ?? edit?.bio ?? "", links };
}

function useEditSheetViewControls({
  open,
  callsign,
  field = "name",
  initial,
  avatarUrl = null,
  coverUrl,
  xHandle = null,
  loadError = null,
  onReload,
  onClose,
  onSave,
  onReopen,
  getAccessToken = noToken,
}: Readonly<{
  open: boolean;
  callsign: string;
  /** The field it opens on. */
  field?: ProfileEditField;
  /** What the sheet shows; null while it loads. */
  initial: SocialProfileEdit | null;
  /** The avatar the page shows, drawn while `initial` loads so the picture does not flash the generated one. */
  avatarUrl?: string | null;
  /** The cover the page shows, drawn while `initial` loads; undefined when it is not known. */
  coverUrl?: string | null;
  /** The X account linked to this profile, hidden or not. */
  xHandle?: string | null;
  loadError?: string | null;
  /** Reads the profile again after `loadError`, where that can help. */
  onReload?: () => void;
  onClose: () => void;
  /** `saved` is the last answer: after a refused upload it is newer than `initial`. */
  onSave: (draft: ProfileEditDraft, saved: SocialProfileEdit | null) => Promise<ProfileEditSaveResult>;
  /** Opens the sheet again after a save that closed it at once was refused (its draft and reason kept). */
  onReopen?: () => void;
  getAccessToken?: () => Promise<string | null>;
}>) {
  const [typed, setTyped] = useState<Partial<Record<TextField, string>>>({});
  const [seen, setSeen] = useState(initial);
  const [acknowledged, setAcknowledged] = useState(initial);
  const [picture, setPicture] = useState<PictureChange>({ kind: "keep" });
  const [cover, setCover] = useState<CoverChange>();
  const [hideXChoice, setHideXChoice] = useState<boolean>();
  const [preparing, setPreparing] = useState(false);
  const selection = useRef<symbol | null>(null);
  const gone = initial === null;
  useEffect(() => {
    return () => { selection.current = null; };
  }, [gone, open]);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Set while a save that closed the sheet at once settles: every close until then keeps the draft for a refusal. */
  const keepDraft = useRef(false);
  /** The sheet finished closing and dropped its draft, so a late refusal must not bring it back. */
  const dismissed = useRef(false);
  const edit = acknowledged;
  const text = profileText(edit, typed);
  const callsignInput = useCallsignInput(edit?.callsign ?? callsign, getAccessToken);

  // A new answer goes under the draft, so nothing typed while it was on its way is lost.
  if (initial !== seen) {
    setSeen(initial);
    setAcknowledged(initial);
    if (gone) resetFields();
  }

  const { nameInput, bioInput, linkInput, initialFocus } = useInitialReadyFocus(open, initial, field);

  const ready = edit !== null;
  const { nameChanged, callsignChanged, hideX, hideXChanged, savedHideX, bioChanged, newLinks, detailsChanged, bioLength, badBio, badLinks, bad, nameMessage, check } = profileDraftChecks(edit, text, hideXChoice, callsignInput);
  const changed = detailsChanged || cover !== undefined || picture.kind !== "keep";
  const { preview, canUpload, canUseSource, canRemove } = pictureView(edit, picture, avatarUrl);
  const block = ready
    ? draftBlock({ name: check, callsign: callsignInput, badBio, badLinks, changed })
    : loadBlock(loadError, onReload);
  const waiting = waitingFor();
  const canSave = block === null && waiting === null && !saving;

  /** What the button waits for, read out while it keeps its verb. */
  function waitingFor(): string | null {
    if (!ready) return "Loading your profile";
    if (preparing) return "Preparing your picture";
    return callsignInput.ready ? null : "Checking your handle";
  }

  function resetFields() {
    setTyped({});
    setPicture({ kind: "keep" });
    setCover(undefined);
    setHideXChoice(undefined);
    setPreparing(false);
    setMessage(null);
  }

  function closed() {
    // "Add links" leaves the page once there is one, so focus lands on Edit instead of nowhere.
    if (document.activeElement === document.body) document.getElementById(EDIT_PROFILE_BUTTON)?.focus({ preventScroll: true });
    if (keepDraft.current) return;
    dismissed.current = true;
    selection.current = null;
    resetFields();
    callsignInput.onChange(edit?.callsign ?? callsign);
  }

  /** Back at the saved choice there is no draft, so it cannot overrule a newer answer. */
  function setHideX(hide: boolean) {
    setHideXChoice(hide === savedHideX ? undefined : hide);
  }

  function setText(field: TextField, value: string) {
    setTyped((draft) => ({ ...draft, [field]: value }));
  }

  async function choose(input: HTMLInputElement, kind: "picture" | "cover" = "picture") {
    const chosen = input.files?.[0];
    input.value = "";
    if (!chosen) return;
    const id = Symbol();
    selection.current = id;
    setPreparing(true);
    setMessage(null);
    const image = await stageImage(chosen, kind);
    if (id !== selection.current) return;
    setPreparing(false);
    if (typeof image === "string") setMessage(diagnosticMessage(image, { code: "invalid_request" }));
    else if (kind === "cover") setCover(image);
    else setPicture(image);
  }

  function showFailure(error: NonNullable<ProfileEditSaveResult>) {
    if (typeof error === "string") {
      // The handle may be the reason: ask again, so its field stops saying "Available".
      if (callsignChanged && !dismissed.current) callsignInput.onChange(callsignInput.value);
      return setMessage(error);
    }
    // Retry only writes the server has yet to confirm.
    setAcknowledged(error.saved);
    if (error.failed === "cover") setPicture({ kind: "keep" });
    if (cover?.kind === "none") setCover(undefined);
    setMessage(error.message);
  }

  async function save() {
    if (!canSave) return;
    dismissed.current = false;
    setSaving(true);
    setMessage(null);
    // Name, bio, links and photo choices show on the page at once; a new callsign or upload waits for the server.
    const instant = edit === initial && !cover && !callsignChanged && picture.kind !== "upload" && onReopen !== undefined;
    if (instant) {
      keepDraft.current = true;
      onClose();
    }
    return await (async () => {
      const error = await onSave({
        name: nameChanged ? text.name : null,
        picture,
        ...(cover ? { cover } : {}),
        ...(callsignChanged ? { callsign: callsignInput.value } : {}),
        ...(hideXChanged ? { hideX } : {}),
        ...(bioChanged ? { bio: text.bio } : {}),
        ...(newLinks ? { links: newLinks } : {}),
      }, edit);
      if (instant && error !== null) onReopen();
      if (error !== null) return showFailure(error);
      resetFields();
      if (!instant) onClose();
    })().catch((error: unknown) => {
      if (instant) onReopen();
      setMessage(publicErrorMessage(error, "The update could not be confirmed. Check your profile and try again."));
    }).finally(() => {
      // A refusal that lands before the close finishes reopens a sheet that never closed.
      keepDraft.current = false;
      setSaving(false);
    });
  }

  // The avatar is a label around the file field (the gate's `label.ep-av`): a press opens the picker, and so do Enter and Space.
  const picking = !ready || saving || preparing;
  const banner = coverView(edit, cover, coverUrl);
  const coverEditor = banner ? {
    url: banner.url,
    canUpload: canUpload || !ready,
    disabled: picking,
    choose: (input: HTMLInputElement) => void choose(input, "cover"),
    remove: () => {
      setMessage(null);
      setCover(banner.removal);
    },
  } : null;
  const openPicker = (event: KeyboardEvent<HTMLLabelElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (!picking) event.currentTarget.querySelector("input")?.click();
  };

  return { open, callsign, loadError, onClose, closed, ...text, setText, badLinks, bioLength, badBio, setPicture, message, saving, nameInput, bioInput, linkInput, initialFocus, ready, preview, canUpload, canUseSource, canRemove, bad, block, waiting, choose, save, picking, coverEditor, openPicker, callsignInput, nameMessage, hideX, setHideX, xHandle };
}

function SheetError({ message }: Readonly<{ message: string | null | undefined }>) {
  return message ? <p className={styles.msg} data-tone="bad" role="alert"><DiagnosticText message={message} /></p> : null;
}

/** The whole line turns the switch. An account without X has nothing to hide. */
function HideXRow({ checked, disabled, onChange, xHandle }: Readonly<{ checked: boolean; disabled: boolean; onChange: (hide: boolean) => void; xHandle: string | null }>) {
  if (!xHandle) return null;
  return <label className={styles.epHideX}>
    <XLogo /><b>Hide my X</b><span>@{xHandle}</span>
    <Switch aria-label={`Hide my X, @${xHandle}`} checked={checked} disabled={disabled} onCheckedChange={onChange} />
  </label>;
}

export function EditSheetView(props: Parameters<typeof useEditSheetViewControls>[0]) {
  const { open, callsign, loadError, onClose, closed, name, bio, links, setText, badLinks, bioLength, badBio, setPicture, message, saving, nameInput, bioInput, linkInput, initialFocus, ready, preview, canUpload, canUseSource, canRemove, bad, block, waiting, choose, save, picking, coverEditor, openPicker, callsignInput, nameMessage, hideX, setHideX, xHandle } = useEditSheetViewControls(props);
  return (
    <Sheet className={styles.epSheet} hasCta initialFocus={initialFocus} labelledBy="edit-profile-title" onClosed={closed} onRequestClose={onClose} open={open}>
      <SheetClose onClick={onClose} />
      <SheetHeading id="edit-profile-title" title="Edit profile" />
      <SheetError message={loadError} />
      <ProfilePictureEditor canUpload={canUpload} callsign={callsign} preview={preview} openPicker={openPicker} picking={picking} choose={choose} ready={ready} canUseSource={canUseSource} canRemove={canRemove} saving={picking} setPicture={setPicture} />
      {coverEditor ? <ProfileCoverEditor {...coverEditor} /> : null}
      <div className={styles.field}>
        <div className={styles.epNameLine}>
          <label htmlFor="edit-profile-name">Display name</label>
          <p aria-live="polite" className={styles.msg} data-tone={bad ? "bad" : undefined} id="edit-profile-name-msg">
            {nameMessage}
          </p>
        </div>
        <FieldInput
          aria-describedby="edit-profile-name-msg"
          aria-invalid={bad || undefined}
          autoComplete="nickname"
          disabled={!ready || saving}
          id="edit-profile-name"
          maxLength={64}
          onChange={(event) => setText("name", event.currentTarget.value)}
          onKeyDown={(event) => {
            if (isEnterSubmit(event)) void save();
          }}
          ref={nameInput}
          spellCheck={false}
          value={name}
        />
      </div>
      <CallsignField changed={callsignInput.changed} check={callsignInput.check} disabled={!ready || saving} onChange={callsignInput.onChange} value={callsignInput.value} />
      <HideXRow checked={hideX} disabled={!ready || saving} onChange={setHideX} xHandle={xHandle} />
      <div className={styles.field}>
        <label htmlFor="edit-profile-bio">Bio</label>
        <TextArea
          aria-describedby="edit-profile-bio-hint"
          aria-invalid={badBio || undefined}
          dir="auto"
          disabled={!ready || saving}
          id="edit-profile-bio"
          onChange={(event) => setText("bio", event.currentTarget.value)}
          placeholder="What are you trading, and why?"
          ref={bioInput}
          resize="none"
          rows={2}
          value={bio}
        />
        <p className={styles.msg} data-tone={badBio ? "bad" : undefined} id="edit-profile-bio-hint">
          {badBio ? null : <span>Public · {bioLength}/{PROFILE_BIO_MAX} characters</span>}
          <span aria-live="polite">{badBio ? `Use at most ${PROFILE_BIO_MAX} characters.` : null}</span>
        </p>
      </div>
      <ProfileLinkFields bad={badLinks} disabled={!ready || saving} first={linkInput} links={links} onEnter={() => void save()} setText={setText} />
      <SheetCta>
        <SheetError message={message} />
        <MainAction block={block} onPress={() => void save()} verb="Save" waiting={waiting ?? false} working={saving ? "Saving…" : null} />
      </SheetCta>
    </Sheet>
  );
}

/** One line for each site: its mark, its name, and what the trader types or pastes. */
function ProfileLinkFields({ bad, disabled, first, links, onEnter, setText }: Readonly<{
  bad: readonly ProfileLinkKind[];
  disabled: boolean;
  first: RefObject<HTMLInputElement | null>;
  links: Readonly<Record<ProfileLinkKind, string>>;
  onEnter: () => void;
  setText: (field: ProfileLinkKind, value: string) => void;
}>) {
  const wrong = SITES.format(bad.map(kind => PROFILE_LINKS[kind].label));
  return <fieldset className={styles.epLinks}>
    <legend>Links</legend>
    {PROFILE_LINK_KINDS.map((kind, index) => <div className={styles.epLink} key={kind}>
      <label htmlFor={"edit-profile-" + kind}><ProfileLinkIcon kind={kind} />{PROFILE_LINKS[kind].label}</label>
      <FieldInput
        aria-describedby={bad.includes(kind) ? "edit-profile-links-msg" : undefined}
        aria-invalid={bad.includes(kind) || undefined}
        autoCapitalize="none"
        autoComplete="off"
        disabled={disabled}
        id={"edit-profile-" + kind}
        maxLength={200}
        onChange={event => setText(kind, event.currentTarget.value)}
        onKeyDown={event => { if (isEnterSubmit(event)) onEnter(); }}
        placeholder={kind === "pump" ? "Wallet, name or link" : "Name or link"}
        ref={index === 0 ? first : undefined}
        size="md"
        spellCheck={false}
        value={links[kind]}
      />
    </div>)}
    <p aria-live="polite" className={styles.msg} data-tone={wrong ? "bad" : undefined} id="edit-profile-links-msg">
      {wrong ? `${wrong}: use your name there or a link to your profile.` : null}
    </p>
  </fieldset>;
}

function profileChanges(draft: ProfileEditDraft): SocialProfileEditRequest {
  return {
    ...(draft.callsign !== undefined ? { callsign: draft.callsign } : {}),
    ...(draft.hideX !== undefined ? { hide_x: draft.hideX } : {}),
    ...(draft.name !== null ? { display_name: draft.name } : {}),
    ...(draft.bio !== undefined ? { bio: draft.bio } : {}),
    ...(draft.links ? { links: draft.links } : {}),
    ...(draft.cover?.kind === "none" ? { cover: "none" } : {}),
    ...(draft.picture.kind === "source" || draft.picture.kind === "none" ? { picture: draft.picture.kind } : {}),
  };
}

/** The edit sheet wired to `GET`/`PUT /api/social/me/profile` and the picture upload. */
export function EditProfileSheet({
  open,
  callsign,
  field,
  avatarUrl,
  coverUrl,
  xHandle,
  api,
  onClose,
  onSaved,
  onPreview,
  onReopen,
}: Readonly<{
  open: boolean;
  callsign: string;
  field?: ProfileEditField;
  avatarUrl: string | null;
  coverUrl?: string | null;
  /** The X account linked to this profile, hidden or not. */
  xHandle?: string | null;
  api: SocialApiOptions;
  onClose: () => void;
  onSaved: (edit: SocialProfileEdit) => void;
  /** Shows a save's details on the page before the server answers; null takes them back. */
  onPreview?: (preview: ProfilePreview | null) => void;
  /** Opens the sheet again; a save that closed it at once and was refused needs it. */
  onReopen?: () => void;
}>) {
  const queries = useAppQueryClient();
  const [edit, setEdit] = useState<SocialProfileEdit | null>(null);
  const [loadError, setLoadError] = useState<Readonly<{ message: string; retry: boolean }> | null>(null);
  /** The sheet reopens after a refusal: keep the draft and its answer instead of reading again. */
  const reopening = useRef(false);
  const isOpen = useRef(open);
  /** The read whose answer still counts: a later opening or a save takes its place. */
  const reading = useRef(0);
  const pendingSave = useRef<AbortController | null>(null);
  const pendingRename = useRef<SocialProfileEdit | null>(null);
  useEffect(() => () => {
    pendingRename.current = null;
    pendingSave.current?.abort();
  }, []);

  function closeEditor() {
    // Switching routes unmounts the editor. Keep the retry draft until the owner leaves.
    if (pendingRename.current) {
      onSaved(pendingRename.current);
      pendingRename.current = null;
    }
    onClose();
  }

  useEffect(() => {
    isOpen.current = open;
  }, [open]);
  /** Reads the profile through the shared cache (OA-38). */
  function load() {
    const read = ++reading.current;
    setLoadError(null);
    queries.fetchQuery({ ...profileEditQuery(api.getAccessToken), staleTime: 0 }).then(
      (body) => {
        if (read !== reading.current) return;
        if (body.callsign && body.callsign !== (edit?.callsign ?? callsign)) {
          setEdit(null);
          setLoadError({ message: "Your account changed. Reopen your profile to edit it.", retry: false });
          return;
        }
        setEdit(body);
      },
      (error: unknown) => {
        if (read === reading.current) setLoadError({ message: publicErrorMessage(error, "Your profile could not load."), retry: true });
      },
    );
  }

  useEffect(() => {
    if (!open) return;
    if (reopening.current) {
      reopening.current = false;
      return;
    }
    load();
    return () => {
      reading.current += 1;
    };
    // Read once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** An answer the server wrote before a save must not land on top of it. */
  async function dropRead() {
    reading.current += 1;
    await queries.cancelQueries({ queryKey: queryKeys.me.profileEdit() });
  }

  function failedImageSave(result: Exclude<ApiResult<SocialProfileEdit>, { status: "ok" }>, latest: SocialProfileEdit | null, failed: "photo" | "cover"): ProfileEditSaveResult {
    if (latest === edit || !latest) return result.status === "error"
      ? diagnosticMessage(`Your ${failed} update could not be confirmed. Check your profile before trying again.`, result)
      : editRefusalMessage(result);
    queries.setQueryData(queryKeys.me.profileEdit(), latest);
    if (latest.callsign && latest.callsign !== callsign && isOpen.current) pendingRename.current = latest;
    else {
      pendingRename.current = null;
      onSaved(latest);
    }
    // Advance acknowledged details independently from the opening snapshot, which resets drafts.
    return { saved: latest, failed, message: diagnosticMessage(result.status === "error"
      ? `Your profile details were saved, but your ${failed} update could not be confirmed. Check your profile before trying again.`
      : `Your profile details were saved, but your ${failed} was not saved. Try again or choose another ${failed}.`, result) };
  }

  async function save(draft: ProfileEditDraft, current: SocialProfileEdit | null): Promise<ProfileEditSaveResult> {
    const instant = !pendingRename.current && !draft.cover && onPreview !== undefined && onReopen !== undefined && draft.callsign === undefined && draft.picture.kind !== "upload";
    if (instant && current) {
      onPreview({
        display_name: draft.name !== null ? normalizeDisplayName(draft.name) || null : current.display_name,
        bio: draft.bio !== undefined ? normalizeProfileBio(draft.bio) || undefined : current.bio,
        links: linksAfter(current.links, draft.links),
        hide_x: draft.hideX ?? current.hide_x,
        avatar_url: draft.picture.kind === "none" ? null : draft.picture.kind === "source" ? current.source_avatar_url ?? null : current.avatar_url,
      });
    }
    const saving = saveDraft(draft);
    // The confirmed answer (`onSaved`) or the page's own values replace the preview.
    return instant ? saving.finally(() => onPreview?.(null)) : saving;
  }

  async function saveDraft(draft: ProfileEditDraft): Promise<ProfileEditSaveResult> {
    pendingSave.current?.abort();
    pendingSave.current = new AbortController();
    const signal = pendingSave.current.signal;
    const scoped = { ...api, signal };
    await dropRead();
    let latest = pendingRename.current ?? edit;
    const change = profileChanges(draft);
    const owner = () => latest?.callsign ?? callsign;
    if (Object.keys(change).length > 0) {
      const saved = await saveProfileEdit(scoped, change, owner());
      if (signal.aborted) return "Save cancelled.";
      if (saved.status === "error") return diagnosticMessage("Your profile update could not be confirmed. Check your profile and try again.", saved);
      if (saved.status !== "ok") return editRefusalMessage(saved);
      latest = saved.body;
    }
    // Apply each image in order so a retry can keep the changes already saved.
    for (const [image, upload, label] of [
      [draft.picture, uploadProfilePicture, "photo"],
      [draft.cover, uploadProfileCover, "cover"],
    ] as const) {
      if (image?.kind !== "upload") continue;
      const uploaded = await upload(scoped, image.blob, owner());
      if (signal.aborted) return "Save cancelled.";
      if (uploaded.status !== "ok") return failedImageSave(uploaded, latest, label);
      latest = uploaded.body;
    }
    if (latest) {
      await dropRead();
      // The save's answer is the editor's read now (OA-38); the account avatar's `me` is refreshed by the page.
      queries.setQueryData(queryKeys.me.profileEdit(), latest);
      pendingRename.current = null;
      setEdit(latest);
      onSaved(latest);
    }
    return null;
  }

  const reopen = onPreview && onReopen ? () => {
    // Opened again by hand meanwhile: nothing to skip.
    if (!isOpen.current) reopening.current = true;
    onReopen();
  } : undefined;
  return <EditSheetView avatarUrl={avatarUrl} coverUrl={coverUrl} xHandle={xHandle} callsign={edit?.callsign ?? callsign} field={field} getAccessToken={api.getAccessToken} initial={edit} loadError={loadError?.message} onReload={loadError?.retry ? load : undefined} onClose={closeEditor} onReopen={reopen} onSave={save} open={open} />;
}

function ProfilePictureEditor({ canUpload, callsign, preview, openPicker, picking, choose, ready, canUseSource, canRemove, saving, setPicture }: Pick<ReturnType<typeof useEditSheetViewControls>, "canUpload" | "callsign" | "preview" | "openPicker" | "picking" | "choose" | "ready" | "canUseSource" | "canRemove" | "saving" | "setPicture">) {
  return (
      <div className={styles.epPhoto}>
        {canUpload ? (
          <label className={styles.epAv} onKeyDown={openPicker} tabIndex={0} title="Change picture">
            <Avatar seed={callsign} size={89} url={preview} />
            <FileField
              accept="image/png,image/jpeg,image/webp"
              disabled={picking}
              hidden
              onChange={(event) => void choose(event.currentTarget)}
            />
            <span aria-hidden="true" className={styles.epBadge}>
              <UploadIcon />
            </span>
            <span className="sr">Change picture</span>
          </label>
        ) : (
          <span className={styles.epAv}>
            <Avatar seed={callsign} size={89} url={preview} />
          </span>
        )}
        <div className={styles.epT}>
          <b>Profile picture</b>
          <span>{canUpload || !ready ? "PNG, JPG or WebP, up to 2 MB." : "Photo uploads are not available right now."}</span>
          {canUseSource || canRemove ? (
            <div className={styles.epActs}>
              {canUseSource ? (
                <KitButton variant="text" size="xs" disabled={saving} onClick={() => setPicture({ kind: "source" })}>
                  Use X photo
                </KitButton>
              ) : null}
              {canRemove ? (
                <KitButton variant="text" size="xs" disabled={saving} onClick={() => setPicture({ kind: "none" })}>
                  Remove photo
                </KitButton>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

  );
}
