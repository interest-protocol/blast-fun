# Blast web audio

Open Sound from the speaker in the desktop dock or beside the phone Home ticker. Touch devices can also open it in Settings under Feel. The Home sound shortcut toggles effects. Music is independent.

Choose Classic (the original), Velvet (mallets), Arcade (stepped notes), Turbo (bass), Anime or 8-Bit. Selecting a set saves it and previews buy, sell, click and movement in order. A play button tests its own sounds, even while muted. Previews never submit actions, change the master switch or use a live trade’s sound budget. A new preview interrupts the last one.

Sound effects start off on all devices until the visitor opts in. The shared app layout loads the synth and presets on opening the mixer or restoring enabled effects. It keeps the same engine across page changes. The master choice follows the existing account preference. The set and seven switches stay on this device. Touch starts with only My buys, My sells and Market trades selected. Clicks includes switches and follows. Movement includes menus, sheets and page changes. Alerts covers notifications and errors. Rewards covers commitments, claims and milestones.

Cozy Vinyl Groove starts off in an independent tab. Opening the mixer does not fetch audio. Turning music on loads the track, loops it across in-app navigation and keeps playing while the tab is hidden. Reloading the tab restores the choice. If autoplay is blocked, the next eligible gesture starts it.

### Anime and 8-Bit

Both sets keep personal confirmation phrases on phones. Public trades still use short ticks. The synth plays the melodies directly. It loads no show or game recordings.

- Anime plays short phrases from Beethoven’s [Ode to Joy](https://www.ibiblio.org/mutopia/ftp/BeethovenLv/ode/ode-let.pdf) for buys, sells and claims. Notifications use the [Westminster school chime](https://www.m-p.co.uk/muk/acrobat/tech/gongrods.pdf).
- 8-Bit uses a coin pickup, a descending score counter and a reward arpeggio. Its alert quotes Grieg’s [In the Hall of the Mountain King](https://imslp.org/wiki/Peer_Gynt_Suite_No.1,_Op.46_(Grieg,_Edvard)).
- The clicks and 8-Bit slide use oscillator approximations of measured pitches from Kenney’s [Interface Sounds 1.0](https://opengameart.org/content/interface-sounds) (click_001, tick_002, maximize_008, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)). No samples are bundled.

### Classic

The table describes Classic when the relevant channel is enabled.

| Page or surface | Action | Sound |
| --- | --- | --- |
| All pages in the app shell | Open a page, press a button or select a tab | Soft glide when the page changes. Short tap for ordinary controls. |
| All pages in the app shell | Open or close Search, a menu or a sheet, or change a switch | Soft up or down motion cue. Sheets that appear on their own stay silent. |
| Home `/` and `/feed`, post `/p/[postId]`, profiles `/@[callsign]` and their follower and following lists | Open, react, reply, share, post, follow or unfollow | Soft taps for controls. A short rising or falling phrase for follow and unfollow. Feed refreshes and social counts stay silent. |
| Presale list `/presale` and Blast workspace on Home | Browse, filter, sort, expand details or pick a market | Soft control sounds. Bulk price, volume and activity updates stay silent. |
| Coin `/coin/[coinKey]` and presale `/presale/[presaleId]` | A new live trade reaches the displayed market | Background tick. Buy ticks rise and sell ticks fall. On a phone a buy worth at least $100 gets a stronger tick. At most one market tick plays every 1.2 seconds. Historical rows and reconnect batches stay silent. |
| Coin and presale pages, workspace, portfolio and the site-wide Swap sheet | Confirm a buy or sell | A rising buy or falling sell cue when the trade lands. Phones play one tick per result, even during a burst of market ticks. Desktop plays two notes. Quote changes, pending signatures and cancelled wallet prompts stay silent. The Swap sheet uses two lower notes for a refused trade. |
| Presale and commitment sheet | Charge, release and confirm a commitment | Notes rise during the hold, a short sweep on release, and a separate two-note landing once confirmed. A failed commitment gets two lower notes. |
| Portfolio and tabs `/portfolio/{presales,claims,launches,rewards,vestings}`, vesting `/vesting` and `/vesting/[scheduleId]`, coin and presale claim actions | Manage positions, view balances, claim or request a refund | Soft control sounds and a clear three-note cue for a confirmed claim or refund. Balances, accrual and pending claims stay silent. |
| Competitions `/competitions` and `/competitions/[slug]` | Browse rules and standings, or trade | Soft control sounds and normal confirmed-trade cues. The timer and standings refreshes stay silent. |
| Notifications `/notifications` and the header bell | Open or read a notification, or receive a new one | Soft control sounds and a quiet bell for a new delivery. Existing unread counts, catch-up reads and hidden tabs stay silent. |
| Create presale `/create`, launch coin `/launch`, allowlist tool `/presale/allowlists/new` | Fill fields, upload, preview or submit | Soft control sounds. Typing, validation and wizard progress stay silent. |
| Settings `/settings`, sign-in `/sign-in`, invites `/invites`, presale receipt `/presale/[presaleId]/receipt/[wallet]` | Change a setting, sign in, copy, share or inspect | Soft control sounds. Typing, loading and passive account status stay silent. |
| Legal pages, share-card pages and the fallback terminal at `/` when the app is disabled | Read or share | Silent. |

Effects wait for the first gesture, stay silent in hidden tabs and use the browser’s synthesizer. The music is Mission Control’s *Cozy Vinyl Groove*, from the source `cozy-vinyl-groove.wav` in Blast history at `9b6bb418f`. The WAV’s embedded metadata identifies it as made with Suno. The full 188-second track is a quiet, 48 kbps stereo MP3 of 1,129,536 bytes. The browser sets the media URL when the reader turns on music or the saved setting is on. Effects, playback and the action map add no API requests. Music uses a static file that the browser can fetch in ranges.
