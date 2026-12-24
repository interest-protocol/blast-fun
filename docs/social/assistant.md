# The assistant on the website

Status, 24 December 2026: the chat is built and off (`BLAST_ASSISTANT_ENABLED`). The website's
`/api/agent/…` route and the agent's side of it are not built, so a question gets no answer yet.

One Blast account has one agent, on Telegram and on the website. The agent (repository
`blast-agent`) thinks, remembers and words every answer. The website draws the answers. A trade
always ends in the website's own form, which quotes, confirms and signs. The chat never signs.

The schemas are in [`contract.ts`](../../packages/core/src/modules/assistant/contract.ts).

## Who calls whom

The browser calls the website's server at `/api/agent/…`. The server takes the account from its
session, signs the request for the agent's API with its own key (`blast:web`, one token per
request, 60 seconds) and passes the answer on. The browser never sees the agent's address or key.
An account without an invite gets `notAdmitted` (403) on every route.

| Route on the agent | Request | Answer | Called when |
| --- | --- | --- | --- |
| `GET /v1/me` | | `meSchema` | the person's page opens |
| `POST /v1/chat` | `chatRequestSchema` | events, `chatEventSchema` | a message is sent |
| `PATCH /v1/settings` | `settingsChangeSchema` | `settingsSchema` | a setting changes |
| `GET /v1/models?provider&query&cursor` | | `modelsSchema` | the model picker opens |
| `PUT /v1/keys/{provider}` | `saveKeySchema` | `keyStateSchema` | a key is saved |
| `DELETE /v1/keys/{provider}` | | 204 | a key is removed |
| `GET /v1/credits` | | `creditsSchema` | the Credits part opens |
| `GET /v1/conversations?query&cursor` | | `historySchema` | History opens or is searched |
| `GET /v1/conversations/{id}?cursor` | | `conversationTurnsSchema` | one is opened |
| `DELETE /v1/conversations/{id}`, `DELETE /v1/conversations` | | 204 | one or all are deleted |
| `GET /v1/tools` | | `toolsSchema` | Tools opens |
| `GET /v1/memory` | | `memorySchema` | Memory opens |
| `PATCH /v1/memory/{id}` | `memoryChangeSchema` | `memoryItemSchema` | an item is edited |
| `DELETE /v1/memory/{id}`, `DELETE /v1/memory` | | 204 | one or all are deleted |
| `POST /v1/voice/hear?turn` | the clip, `audio/pcm` | `heardSchema` | a recording ends |
| `POST /v1/voice/say` | `{ turn }` | `audio/mpeg`, or 404 | an answer is to be spoken |

Any other answer is `refusalSchema`. The Telegram link keeps the website's own route,
`/api/social/telegram`.

## Rules the agent's side must keep

- **A turn is paid once.** The browser makes the turn's id. The same id again returns the same turn.
- **Stop means stop.** When the browser closes the stream, the agent stops working on the turn.
- **Say what it does.** `doing` is what Telegram shows while a person waits: "Checking JOEY". The
  website words it, from the first moment and without a request.
- **An answer grows, and can shrink.** Each `answer` holds everything written so far and replaces the
  one before. A line that fails a later check is left out of the next one. What must not be shown
  early (a person's own money, facts of another coin) comes with the last `answer` only.
- **Figures come whole.** A figure is finished text with its name. One that is not known is left out,
  and what is missing is a `note`.
- **Rows are numbered.** "open 2" typed back means number 2 of the last answer.
- **Never silent.** At least one line every 15 seconds, or a comment line (`:`) when nothing changed.
  The website calls a stream dead after 40 silent seconds and offers to ask again with the same turn.
- **A trade is a wish, not an order.** The block holds the side, the coin and the amount. It has no
  price, route or bytes, and the website ignores any it is sent.
- **A ready answer is the agent's own words.** A pressed one comes as `via: "choice"` and, like
  spoken words, never runs an order by itself, even with Auto on: its label can say less than it sends.
- **No picture addresses.** The browser would load any address it is given, and one written by the
  agent could carry out what it read. A coin shows the logo the website already knows, or its letter.
- **A key goes in and never comes out.** Not in an answer, a log or an error. The website's server
  does not log the body either, and the field is emptied as soon as it is sent.
- **Words about the page are data.** The coin on screen says what "this" means. It grants nothing.

## Voice

Agreed with the voice chat on 23 December 2026, the clip's format on 24 December. Not built on the
website.

- One clip per press, at most 60 seconds. The microphone is open only while the person records.
- The clip is raw sound: 16-bit little-endian mono at 16 kHz, 32 KB a second, so a minute is
  1.92 MB. A small webm or mp4 file can hold hours of silence, and raw sound cannot hide its length.
  Over 61 seconds the agent answers `tooLong`.
- The browser makes it from the recording when the person stops: `decodeAudioData` of an
  `OfflineAudioContext(1, 1, 16000)`, its channels mixed into one and held to -1..1, as an
  `Int16Array`. No library.
- The website's server passes the bytes on as they are, and signs the SHA-256 of those bytes.
- The words go into the message box and are sent as a normal turn. A turn with spoken words never
  runs an order by itself, even with Auto on: it shows the card and waits for the press.
- An answer is spoken by its turn, never by text, for the account that owns it and for 10 minutes.
  It is paid once, so the browser keeps the sound for a replay.
- The agent picks the spoken words. Addresses, links and commands are only shown.
- The daily limit is not decided. The voice chat proposes 0.30 US dollars a day per account,
  shared with Telegram, which is about 35 normal voice turns.

## Scale

A closed chat makes no requests: no timer, no socket, no unread count. With 10,000 tabs open and
the chat closed, that is 0 requests a second. Opening the chat asks nothing either. A message is one
stream, and one trade button pressed is one coin read. If one tab in ten sends a message in the same
five minutes, that is about 3 streams started a second. This is an estimate and nothing was measured.

## Open questions

1. Invites, and who signs for an invited person, wait for Jose (`blast-agent` pull request 235).
   Nothing here assumes an answer. Whatever it is, a tab must not ask the agent whether its
   visitor is invited: that would be a request from every open tab.
2. Memory today is a name and a reply style. Lists of remembered facts need the agent's storage.
3. History from Telegram: should it show on the website from the first day, or web chats only?
