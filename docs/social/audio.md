# Blast web audio

The Sound button sits above the service dot at the bottom of the desktop rail; on desktop Home, M opens it too. The
phone Profile menu and Feel in touch Settings open the same menu: background music, **Trades and alerts**, **Pages and
menus**, and one volume for all.

## What sounds

Trades and alerts have one sound, a cash drawer and its bells: the ka-ching (Jose, 2026-12-23). A buy is the ka-ching and
a sell is the same one reversed. An alert and a failure are pieces of it. Moving around is Dew, a drop in still water
(Jose, 2026-12-23), about 22 dB under the ka-ching.

| When | Sound |
| --- | --- |
| A buy or a sell of the coin you have open | A ka-ching, or its reverse: short and soft |
| The same, from $100 and from $1,000 | The full one, then the full one with more coins |
| Your own buy or sell confirms | The full ka-ching or its reverse, once per transaction |
| Your own buy or sell fails | The drawer shuts and no bell rings, once per transaction |
| An alert arrives | The two bells alone, soft |
| The open coin graduates | The ka-ching from $1,000 |
| A menu, window, sheet or fold opens, or closes | A drop, or the same drop turned around |
| A tab or a segment changes | A smaller drop, one of three |
| Another page arrives | A drop of its own |

Moving around sounds by what changed on the page, so a press that changes nothing is silent and no component opts in
(`navigation-sound.ts`): it is watched for half a second after a key or a press on a control, and only for the press itself
anywhere else. Typing is silent, and so is anything that opens by itself. One press makes one sound at most: a link in a menu gives the page's sound, not the menu's too. In Blast mode a
press on a coin makes none, because its trade sounds. A newer drop cuts the one before it.

Trades under $1 are silent. Trades that arrive together make one sound, the biggest one's: a sound that has not
started gives way to a bigger trade, and after that only a bigger size (small, $100, $1,000) cuts in for a second. A
transaction sounds once, however many trades it makes.
The coin's own page decides what is heard: a coin that trades in many pools sounds for all of them while in view.
While the music plays, trades land on its beat (`onBeat` in `trade-sound.ts` has the measured offsets).

In another tab, only trades of $100 or more on the coin left open sound, with the same ka-ching. For this the tab keeps that coin's pools streaming, and nothing else (`keepWhileHidden` in the market stream
hub); every screen pauses, and coming back opens a fresh connection, as without sound. Of several open tabs only the
one used last does this (`sound-turn.ts`), so a trader costs at most one extra live connection, and only with Trades
and alerts on. A browser without Web Locks plays only in view. A locked phone stops the page, so it is silent there.

## Rules

- Off until the reader turns it on. `blast.sound` is Trades and alerts, which the account keeps; `blast.soundLevels`
  holds the volume and Pages and menus on this device. Pages and menus goes with Trades and alerts until the reader
  chooses.
- A page that plays nothing downloads no sound file. The player is its own chunk, loaded once the page is idle and only
  while one of the two switches is on, or when the Sound menu opens. The sound file, `blast-sounds.mp3` (87 KB), comes
  after that, on the first press.
- A browser plays nothing before the first press on a page. Until then the Sound button shows a dot and says
  "Sound starts with your next click".
- A press on a Sound control answers with the sound it changed. The first time, that waits for its file, up to 1.5 s;
  a drop waits 0.3 s at most, and is left out after that.
- Nothing else is queued. A cue that finds the sound off, blocked or held by another app is dropped, and trades replayed
  after a lost connection never sound.
- The audio session is `ambient`: an iPhone's silent switch mutes it. An iPhone also sets music volume with its own
  buttons only, so there the slider moves the effects, and at 0 it silences the music too.

Play cues through `useFeelSound().play`. A trade needs no call of its own: its toast sounds when `transaction` is `confirmed` and names its `side`, or when it failed.

## The files

Every clip was made for Blast in code (synthesis, no samples). The masters, the scripts and the listening board are in
the workspace at `outputs/audio/2026-12-23-blast-sound-sets/`; `src/kaching.py` makes every
sound, and `src/web_files.py` writes the MP3 file and the table in `sound-clips.ts`. The ka-ching and its
reverse are the two Jose picked on 2026-12-23: the script stops when it would make anything else. Dew is in
`outputs/audio/2026-12-23-navigation-sounds/`. It sits in the file 20 dB louder than it plays, because MP3 drops detail
that quiet, and the player turns it back down.

*Cozy Vinyl Groove* starts off in an independent tab. Opening Sound does not fetch it. Turning music on loads the
track, loops it across in-app navigation and keeps playing while the tab is hidden. Reloading the tab restores the
choice. If autoplay is blocked, the next eligible gesture starts it. It comes from the source `cozy-vinyl-groove.wav`
in Blast history at `9b6bb418f`; the WAV's embedded metadata identifies it as made with Suno. The full 188-second
track is a quiet, 48 kbps stereo MP3 of 1,129,536 bytes, a static file the browser can fetch in ranges.
