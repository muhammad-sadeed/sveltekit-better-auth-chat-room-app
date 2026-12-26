# Burble (sv-better-auth)

Authenticated peer-to-peer chat rooms. Server handles auth + room codes only; messages go browser-to-browser over WebRTC.

## Stack

- SvelteKit 3 (Svelte 5 runes, `experimental.async`, remote functions), adapter-vercel
- better-auth (email/password + Google) on MongoDB
- trystero (WebRTC, room password derived server-side) — `src/lib/chat/room.svelte.ts`
- Tailwind 4 + shadcn-svelte components in `src/lib/components/ui` (generated; don't hand-format)
- Electron shell (`electron/`) that loads the hosted site — no secrets in the desktop bundle

## Commands

Package manager is **bun** (CI uses `bun install`; keep `bun.lock` the only lockfile; `mobile/` is its own package with its own).

| Task         | Command                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| Dev server   | `bun run dev`                                                                                                |
| Typecheck    | `bun run check` (must be 0 errors)                                                                           |
| Unit tests   | `bun run test` (`bun test src`, files `*.test.ts`)                                                           |
| Lint         | `bun run lint`                                                                                               |
| Build        | `bun run build` — needs Node 22 or 24 (adapter-vercel rejects others)                                        |
| Desktop dev  | `bun run electron:dev`                                                                                       |
| Desktop dist | `bun run electron:dist` / `electron:dist:win`                                                                |
| App          | in `mobile/`: `bun run check`, `bun run prebuild` (then Gradle in `mobile/android`); tests `bun test mobile` |
| App builds   | GitHub: `build-android.yml` (APK), `build-ios.yml` (unsigned IPA to sideload, simulator check)               |

## Layout

- `src/lib/auth.remote.ts`, `src/lib/rooms.remote.ts` — remote functions (forms/queries)
- `src/lib/server/` — auth, mongo client, rooms collection (`{ _id: code, ownerId, createdAt, lastUsedAt, expiresAt }`)
- `src/routes/room/[code]/+page.server.ts` — checks room exists (and marks it in use, `touchRoom`), returns HMAC room key, ICE servers (TURN creds if `TURN_URL`/`TURN_SECRET` set) and the ticket public key
- `src/lib/chat/protocol.ts` — pure wire-protocol helpers (sanitizing, merge/dedupe, ticket verify); tested in `protocol.test.ts`
- `src/lib/server/tickets.ts` — Ed25519 ticket signer, key derived from `BETTER_AUTH_SECRET`
- `src/lib/social.remote.ts` + `src/lib/server/social.ts` — usernames, friends, DMs (server-stored, last 1000 per pair, photos in `dmPhotos`)
- `src/lib/calls.remote.ts` + `src/lib/chat/call.svelte.ts` (singleton) + `src/lib/server/{call-code,ice}.ts` — 1:1 friend voice calls (ringing in Mongo `calls`, audio over trystero)
- `src/lib/server/email.ts` (Resend over fetch; dev without `RESEND_API_KEY` logs the code), `pending-verify.ts` (binds a code to the signing-up browser)
- `src/lib/chat/inbox.svelte.ts` + `inbox-pure.ts` + `src/lib/server/inbox{,-db}.ts` — content-free "pokes" over Nostr relays telling a user's tabs to refetch (calls, DMs, Seen)
- `src/service-worker.ts` + `src/lib/push.svelte.ts` + `src/lib/server/push{,-pure}.ts` + `src/routes/api/push` — Web Push (DMs, calls, friend requests) and the offline page
- `src/lib/sounds.ts` — `play(name)`, `ring(kind)` (returns stop), on/off setting; `src/lib/chat/speaking.ts` — who is talking
- `src/lib/server/ratelimit.ts` — Mongo-backed fixed-window `rateLimit(key, max, windowSec)` (throws 429); shared across serverless instances
- `src/env.ts` — env var declarations (`MONGODB_URI`, `BETTER_AUTH_*`, `GOOGLE_*`, `TURN_*`, `FCM_SERVICE_ACCOUNT`)
- `mobile/` — the native Android and iPhone app (Expo): `app/` screens (file routes), `ui/`, `lib/` (`api.ts`, `session.tsx`, `query.ts`, `room.ts`, `call-engine.ts`, `push.ts`), `modules/burble-native` (Kotlin and Swift: notifications, rings, calls in the background), `plugins/` (changes the generated projects), `ios-extension/`. `#src/*` imports from `src/lib`, `~/*` from `mobile/`
- `src/lib/server/{apns,apple,app-info}.ts` — iPhone notifications, Sign in with Apple, "is the app too old"
- `src/lib/server/app-api{,-pure}.ts` + `src/routes/api/app/[name]` — what the native app calls: `POST /api/app/<name>`, bearer token, JSON (function table in `app-api.ts`)
- `src/lib/server/fcm.ts` — notifications to the native Android app; `server/open-room.ts` — what a room needs, shared by the page and the app
- `electron/main.mjs` + `preload.cjs` — window, always-on-top, auto-updater; `window.desktop` typed in `src/app.d.ts`

## Conventions

- Imports use `#lib/...` with explicit `.ts` extension for TS files (`#lib/chat/room.svelte.ts`).
- Use theme tokens (`bg-card`, `bg-background`, `text-muted-foreground`), never hardcoded hex — app has light/dark toggle.
- Treat everything from peers as untrusted: cap sizes, never use peer-supplied ids as `{#each}` keys, render text only (no `{@html}`).
- Electron: compare URLs by exact `origin`, never `startsWith`. Only `http(s)` goes to `shell.openExternal`. New IPC handlers go through the `handle()` wrapper (rejects non-app origins).
- `DesktopUpdateStatus` lives in both `src/app.d.ts` and `electron/main.mjs` — keep in sync.
- Server actions that a stranger can spam (auth, room create/join/ticket) go through `rateLimit`. `auth.api.*` calls skip better-auth's own limiter.
- CI (`.github/workflows/ci.yml`) runs check/test/lint/build; desktop releases publish only on `v*` tags.
- Log every change set in the Changelog below (newest first).

## How identity works

1. Client calls `roomTicket({ code, peerId: selfId })` (remote command). Server signs `{code, peerId, userId, name, exp}` with Ed25519; in rooms `name` is the unique `@username`.
2. On peer join, each side sends its ticket in `hello`. Receivers verify signature, room code, expiry, and that `peerId` matches the sender, so a ticket can't be replayed by someone else.
3. Displayed names come only from verified tickets; chat messages carry no name. Failed verification shows "Unverified peer".

## Known gaps / ideas

- History relayed to late joiners carries names as reported by the relaying (verified) peer; per-message signatures would close this. Marked "· earlier" in UI.
- History only exists while at least one peer stays in the room (nothing stored server-side, by design).
- Emails are verified (6-digit code via Resend), but usernames and display names are self-chosen: a verified `@username` in rooms means "this account", not "this person".
- Sign-up is padded to 2s so new vs existing emails look the same unless Resend is slower than that. An unverified squatter account blocks the real owner's Google sign-in (better-auth refuses to link to an unverified local account) until an admin deletes it. Remote functions trust the page gate for username/verification (only legacy sessions can be unverified).
- Password reset: anyone can send up to 30 reset emails/h to an address (60s apart per IP); once used up, the owner can't request a new link for up to an hour (links already sent still work). Email timing is hidden only while the work finishes within the 2s pad (cold start / slow Resend can exceed it); rate-limited 429s return unpadded (limit keys don't depend on the account existing).
- Signaling and pokes use public Nostr relays (`RELAYS` in `src/lib/chat/inbox-pure.ts`, no SLA; probed 2026-12-20, re-probe if connects get slow). Relays see a per-user inbox topic + poke timing (no content, no user ids). TURN creds in the room page expire after 24h and aren't refreshed (ticket is).
- Rotating `BETTER_AUTH_SECRET` changes room keys and the ticket key (peers on old/new deploys can't talk until reload).

## Changelog

### 2026-12-26 — iPhone notifications through the ntfy app (Claude, via 1 agent)

- For the sideloaded iPhone app only (Apple sends nothing to apps signed with a free Apple ID): You → Notifications (`mobile/app/settings/ntfy.tsx`) gives an address to paste into the free ntfy app. App API `ntfy({ action?: 'on' | 'off' | 'test' })`.
- **ntfy.sh can read what it carries: `ntfyFor` must never name anyone or hold text.** /privacy says so. A tap opens `burble:///` or `burble:///friends`; the ring itself is shown by the app.
- The address is an HMAC of the user id (always the same, so it's pasted once), stored in `pushSubs` as `ntfy`: it goes with the session that looked at it last.
- ntfy.sh takes 250 a day from all of us together (`NTFY_TOKEN`, optional, counts per account instead of per shared server address). So: messages at most one a minute and only if still unread after 4 s, 40 messages + 40 others a day per person, 10 tests.
- One of ntfy's three servers dropped every connection from the dev machine, and `fetch` keeps to one address: `sendNtfy` tries them one by one.
- Verified: review (5 findings, fixed) + 16 checks with the real ntfy.sh and a memory DB (`.e2e/app-full/ntfy.ts`). Not verified: ntfy on a real iPhone, opening Burble from it, sending from Vercel.

### 2026-12-26 — native app, steps 3 and 4: the real Android and iPhone app (Claude, via 11 agents)

- `mobile/` is now the app: all of the website except admin, pop-outs and paste/drop. Same package id and signing key as the old Android wrapper (`android/`, no longer built), so it installs as an update; people sign in once more. The home-screen widget is ported, **the floating chat bubble isn't**.
- `mobile/lib/types.ts` is the app API's types written by hand: change it with `app-api.ts`. `MIN_APP_VERSION` (`server/app-info.ts`): raise it when a server change breaks older apps; they show "Update Burble".
- **A link must never act**, only open a screen: answering a ring is an event from the phone's own ring screen (`addListener('answer')`), or any link could open the microphone.
- `sendDm` takes an optional `cid` (unique per chat and sender): a repeat returns the first result. The app keeps it across retries.
- Rooms: hidden = left, back = rejoined, except in voice (Android foreground service, iPhone audio mode). Wrap system dialogs over a room in `duringDialog()`. Android stops JS timers in the background unless the `BurbleCall` headless task runs (the call service holds it).
- With notifications on, the system shows messages also while the app is in front, so `notify.ts` shows no toasts then.
- No entrance animation on anything that can appear while the app starts: Reanimated can leave it invisible (it hid incoming calls).
- **iPhone tab bar** is Apple's own (`NativeTabs`, Liquid Glass from iOS 26); Android keeps the JS tabs. Pages scroll behind it, and `useSafeAreaInsets().bottom` includes it on tab pages: anything that covers the bar must use `initialWindowMetrics`. `ThemeProvider` passes the app's light/dark choice to iOS.
- **iPhone**: notifications go straight to Apple (`apns.ts`: VoIP pushes for rings → CallKit, others opened by the extension; the payload is the same sealed one as for Android). Sign in with Apple is on only with a key. `EXPO_PUBLIC_SIDELOAD=1` (the IPA): no notifications, Apple sign-in or extension, since a free Apple ID can't sign those; it has to be signed again every 7 days.
- Server env, all optional: `APNS_KEY`, `APPLE_SIGNIN_KEY`, `APPLE_TEAM_ID`, `GOOGLE_IOS_CLIENT_ID`. GitHub variables: `EXPO_PUBLIC_FIREBASE_{PROJECT_ID,APP_ID,API_KEY,SENDER_ID}`, `EXPO_PUBLIC_GOOGLE_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`; without them no notifications / no Google button.
- Verified: 3 reviews; the engines against the website's own room and call code in Chromium (rooms 147 checks, calls 100); server E2E on memory DBs; the full app on an Android 15 emulator with the website on the other side (sign-up, messages, photos, rooms, voice, calls, blocking, dark mode, 720×1280 with large text). Not verified: real phones, Bluetooth, real Google/Firebase/Apple. iPhone: starts and signs in on an iPhone 11 (iOS 27.2.1, sideloaded); calls, voice and photos there not confirmed yet.
- Sideloading tools were refused by Apple (-29004) in December 2026. What works: Xcode with a free Apple ID; `.e2e/iphone/install.sh <ipa>` (not in git) signs the IPA with a tiny project's profile and installs it over USB. The profile is renewed by building that project again (`-allowProvisioningUpdates`).
- Known: ringback on Android plays as media; drafts and unsent messages are lost when the app is killed; no saving or sharing of photos from a chat.

### 2026-12-25 — fix: someone blocked in voice could keep hearing me (Claude)

- trystero's `addStream` adds the mic a moment after it's called, so an `#unfeed` in between (blocking them, or they leave voice) removed nothing, and they heard me until I left voice. `#feed` now checks again once it's done and cuts them off. Found in review, not seen happening.
- Verified: voice and block tests (39 checks) with the website's `Room` in Chromium. The race itself isn't reproduced.

### 2026-12-25 — native app, step 2: the server part (Claude, via 6 agents)

- **App API**: each entry calls the website's own remote function, so rules and limits are shared: change them there. Commands and queries are called directly, forms through SvelteKit's internal `form.__.fn` (`submit()`), which is why kit is pinned to `~3.1.0`: before raising it, check that a refused form still answers 400. **A new remote function isn't reachable from the app until it's in the table**, with an access level (`public`, `session`, default = verified + username, since the page gate doesn't run for `/api`).
- Bearer only: `bearerOnly()` empties the cookies for these calls and no `Set-Cookie` leaves, so there is nothing for CSRF to use. Tokens must be signed (`requireSignature`). Errors are `{error: {message, field?, code?}}`; the app must act on 401 and on the codes `verify`, `username`, `maintenance`. Bodies ≤3 MB, 16 KB for public calls.
- Google sign-in takes an ID token from the phone; each works once, also after a failed try (the app must ask Google for a new one). Signing in again ends the caller's old session.
- **Phone notifications**: `registerPhone({token, key})` stores into `pushSubs` like a browser. The payload is AES-256-GCM encrypted with the phone's own key, so Google sees no names or text. Off (501) without `FCM_SERVICE_ACCOUNT`. The app must keep "Missed call" when older news follows, and call `unregisterPhone` when switched off.
- **Fixed for the website too**: two sign-ups at the same moment made two users for one person, and Google sign-in then failed for good (now unique indexes on `user.email` and `account.providerId+accountId`). They can't be built while duplicates exist: after the deploy, check that both are in Atlas. Unfriending or blocking during a ring stops the callee's devices at once (`stopCall`); a finished ring no longer sends a stray `callover` 44 s later.
- The test app in `mobile/` uses this API now; the test-only server route is gone.
- Verified: 2 reviews + E2E on memory DBs, one server per area (sign-in, friends/DMs, rooms/calls/pushes, about 800 checks), older website suites (push, block, account), the built Vercel output, and the test app on an Android 15 emulator (rooms, images, voice). Not verified: real Google tokens, real FCM, a real phone, a deployed function (first call `/api/app/me` on a preview), Atlas.

### 2026-12-25 — native app, step 1: a test app joins rooms (Claude, via 1 agent)

- `mobile/`: Expo 58 / React Native 0.88 test app (own `package.json` and `bun.lock`, no design). It proved on an Android 15 emulator that a native app can join rooms with the unchanged website: text, replies, reactions, typing, history, images, voice, 3 people. Metro imports `src/lib/chat/*.ts` directly. It needs a server with the app API (step 2, not live yet).
- `peer-connection.ts` works around two react-native-webrtc bugs: description changes aren't queued (both sides changing voice at once stayed silent for good), and one arriving after close crashes the app. `polyfills.ts` must be the first import.
- Android cuts a hidden app's network after ~5 s and React Native freezes its timers: leave the room and drop the relays on hiding, rejoin on return (1–3 s; without it up to 50 s). A call in the background needs a foreground service.
- **To do before `room.ts` becomes the real app's**: disable every incoming track until its peer is verified (WebRTC plays tracks before `onPeerStream`); rate gates for react/typing/voice; images as files, not base64; throttle typing; the `blocked` list, ticket refresh, `roomCheckIn`; name fallback for peers without `hello`; guard `createOffer` after close; rejoin when the network returns.
- Not verified: real phones, a real voice, mobile networks, iPhone, release build.

### 2026-12-23 — home: room cards line up on desktop (Claude)

- On md+ the "Create a room" and "Join a room" cards share their rows (`grid-rows-subgrid`), so the code boxes stay level however the descriptions wrap or when an error shows.

### 2026-12-23 — account settings, account deletion, Privacy and Terms (Claude, via 1 agent)

- Settings: change password (signs out other devices), signed-in devices (no IPs or tokens sent), delete account. `/privacy` and `/terms` are written from the code: change what's stored or for how long, change them too (and `LEGAL_UPDATED`). `LEGAL_PAGES` are public, edge-cached and up in maintenance: no user data there. `CONTACT_EMAIL` is forwarded by ImprovMX (MX on `mail.burble`).
- better-auth over HTTP is an allow list (`HTTP_ALLOWED`: callback, error, ok). Its limiter counts in `ratelimits` (`customStorage`) and is only on in production.
- Pass `headers` to `auth.api.signIn*`, or the session has no user agent or IP.
- Sessions last 30 days since last use: `SESSION_SEC` in `server/push.ts`, also the TTL of `pushSubs.at`.
- A session's `createdAt` means "really signed in": deleting an account without a password needs it under 24 h old. Anything that creates a session from another one must copy it (`createSession` with `overrideAll`), like the Android handoff. A Google sign-in over an existing session ends the old one (`hooks.after`).
- `deleteUserFully` (`server/delete-user.ts`) is the only way to delete an account: data first, then account, username and sign-in methods in one transaction. **A new collection with user data must be added there or in `deleteSocial`, and to `/privacy`.** Deleted usernames are held 30 days as `userId: 'deleted'`.
- Queries that open pages poll use `userOrLogin()`. It redirects to `/api/signed-out`, an endpoint, never to a page: a redirect to a page can settle the query with `undefined` and crash the open page. It reads `Referer`, since SvelteKit sends no page address with queries.
- Pop-outs (`?overlay`) must never land on `/login` (the window has no frame): use `loginPath()`.
- Don't start a query in the same update as a navigation inside an `$effect.root`: the effect can keep the old page's values for good (see `off` in `notify.svelte.ts`).
- Commands can't redirect. Password fields in new forms start with `_`, so SvelteKit never echoes them.
- TURN runs on the owner's Azure server; its usernames must not identify an account.
- E2E: don't drop the database after the server started, or its indexes (unique, TTL) are gone.
- Verified: security review (9 findings, fixed) + E2E on memory DB, dev and production build. Not verified: a real Google round trip, Electron, Android, Safari/Firefox, Atlas. Known: a browser that strips `Referer` shows an error instead of `/login` when its session ends; a room pop-out notices a signed-out session within 60s.
- After the deploy, drop the old `rateLimit` collection in Atlas once (unused, holds IPs, no TTL).

### 2026-12-23 — ended chats stay reportable for 30 days; full photo storage evicts the oldest (Claude, via 1 agent)

- Unfriending or blocking no longer deletes the chat: `hideChat()` moves its newest 200 messages and their photos to `conv: 'ended:<pairKey>'` (`hiddenConv`) with a 30-day TTL (`expiresAt`). No friendship has that id, so pages, routes and counts don't find it. **Always look up `dms`/`dmPhotos` by `pairKey` plus a friendship check, never by "is this user in `conv`"** (only `reportMessage` does that, on purpose). One hidden chat per pair. Messages their author deleted aren't kept.
- Run `hideChat` only after the friendship is gone. When deleting the photos of a message use `photosOf()`: the chat may be moving right now. `addFriend` hides leftovers, so friends again start empty.
- `endFriendship()` deletes the friendship and writes `endedChats` `{_id: pairKey, users, knownAs, at, expiresAt?}` in one transaction; it feeds `recentlyEnded()` ("Recently ended chats" on /friends, both sides). Nothing there may differ between unfriended and blocked. No `expiresAt` = not hidden yet: the TTL skips it, and `finishEnded()` (from `friends()`, once a minute per instance) finishes anyone's leftovers, 30 days counted from `at`. `hideChat` only moves messages older than its own start and does nothing if they're friends again.
- `endedChats.knownAs` and `blocks.username/name` are how people were called **then**. Never resolve the current username, name or avatar of someone removed or blocked: they could be followed through a rename. Blocking by id stores the name the caller knew.
- `deleteDm` only takes messages of the live chat, so hidden ones can't be erased after becoming friends again.
- `reportUser({ messages: true })` attaches up to 20 of their newest messages to the reporter (live or hidden chat, 1000 characters each, newest 3 photos copied). 30 person reports a day.
- DM photos ≤160 MB (`ALL_PHOTO_BYTES`), measured with `collStats` on every photo (no cache; if it can't be read, photos are refused and text still works). At the ceiling (`makeRoom`) the sender's own photos past their budget go first, then the oldest of all. The 30 MB per sender doesn't count ended chats (it would let someone destroy evidence).
- `prunePhotos` queries must only filter on and return what the index holds: even a filter on `conv` made MongoDB read the images.
- `reportPhotos`: own 40 MB, 6 MB per reporter per 24h, never evicts DM photos. Full → the report is saved without the photo and the admin page says so. Resolving a report deletes its copies after a day (`dateCopies`), unless another open report shows them. `reportMessage` 30 a day.
- `message-menu.svelte`: a click counts only if the press began on the menu (it can open under the finger).
- /privacy names these numbers (200 messages, 30 days, 20 messages, 3 photos): change both.
- Verified: review (6 findings, fixed) + E2E on memory DB. Known: an ended chat's author can't delete messages in it any more; someone blocked who renames shows in room history relayed by others until they've been in the room with me. Not verified: Atlas, real phones, Safari, Electron, screen readers.

### 2026-12-23 — block people (Claude, via 1 agent)

- `blocks` `{_id: from:to, from, to, at}` (user ids, cap 500, 60/10min). `blockUser` writes the block **first**, then runs `unfriend()` (same path as `removeFriend`). Every write that makes a friendship re-checks blocks afterwards, so an accepted friendship and a block never coexist, and features that need a friendship need no check of their own. **Any new way to become friends must re-check too** (`acceptFrom`).
- The blocked person isn't told: their request is stored as pending, `friends()` hides it from the blocker, no push, not counted in the blocker's 50. Unblocking deletes it (looks declined). Someone who blocked must unblock before adding.
- Rooms: the page load returns `blocked`, refetched on focus, on becoming visible and every 60s while visible. `Room.setBlocked` hides text, images, typing, reactions, voice and history, and withholds my voice. Use `isBlocked(name)` / `#welcome(peerId)`, not `peer.verified`, for anything shown from or sent to one peer. After awaiting `#verifying`, use its result: `this.peers[peerId]` is gone if they left. What I write still reaches them (the dialog says so). Listed as "Blocked" in who's here.
- Block and report take the ticket's user id (`findUser`): it outlives a rename and an admin username reset. `report-dialog` `kind: 'block'` blocks first, then reports; a failed report stays open to retry.
- Friend rows and the DM header have one "⋮" menu (`message-menu` with `label`, `focus: true`): closes on tabbing out and on a second click; long press unchanged.
- `startCall` re-checks the friendship after writing the ring.
- Verified: review (6 findings, fixed) + E2E on memory DB with an in-process relay (blocked user vs stranger, races, rooms incl. voice bytes, 320/375/1280). Not verified: real phones, Safari/Firefox, Electron, Android bubble, screen readers, real push.
- Known: a modified client that sends no `hello` shows as "Unverified peer", so a block can't catch it. Relayed history is matched by @username (misses an old name never verified here, or a relayer who lies). A ring notification already on a phone can stay up to 45s after blocking.

### 2026-12-23 — notifications when Burble is closed (Claude, via 1 agent)

- **Web Push** for DMs, calls, missed calls, friend requests/acceptances. Switch in Settings, one-time offer on home per account. VAPID keys derive from `BETTER_AUTH_SECRET` (rotating it makes browsers subscribe again). `pushSubs` `{_id: sha256(endpoint), userId, sid, …}`, max 10 per user, known push hosts only. `push(to, kind, from, text?)` runs after the response (`waitUntil`), never throws, logs no endpoints or text.
- **Opt-in is per account and browser** (`burble:push` = `on:<userId>`): every page asks `GET /api/push` who is signed in and drops the browser's subscription if it's someone else or nobody. Each push checks that the session still exists and hasn't expired.
- **Worker caches nothing. Never enable navigation preload**: navigations the worker leaves alone (`/api/*`, `?overlay`) would be requested twice and use up one-time links (Google code, handoff token).
- **Every push must show something**: WebKit ends the subscription otherwise, even with the app in front. Nothing to say → silent notification under tag `quiet`, closed at once.
- **Order**: payloads carry `at`; the worker drops older news. A ring's end is sent only once `calls.rung` is set, else `ring()` sends it. `endCall` is one atomic update, so an answered call is never "Missed call".
- Friend request pushes: once a day per person, titled with `@username`. Deleting an unread DM corrects the notification (`pushDeleted`, called from `eraseMessage`).
- Tab title and app badge show the unread count.
- Root layout calls `refreshPush` untracked: it reads `page.url`, and otherwise asked `/api/push` on every navigation (60 per 10 min, then 429).
- Verified: review (10 findings, fixed) + E2E on memory DB with recorded pushes, dev and Node 24 production build. Not verified: real push services, iPhone/Safari, Firefox, Android.
- Known: notifications stop when the session expires; an unanswered ring keeps a function alive ~44 s; a device clock running well ahead drops rings (the missed call still comes); not in the desktop app.

### 2026-12-23 — DMs: history, replies, reactions, delete, photos (Claude, via 1 agent)

- Keeps the last 1000 messages per pair. `dmThread` returns the newest 40, `dmOlder` earlier pages; `joinThread` in `chat/dm.ts` joins them. `changed` carries the last hour's reactions/deletions on older messages; if it was cut (`changedFrom`) and the tab may have missed some, it starts over. Times in it are the server's. Limits live in `chat/dm.ts`.
- `dms` docs may have `re`, `photo {id,w,h}`, `reactions`, `deleted`, `changedAt`; old docs have none. Show text through `dmText()`, delete through `eraseMessage()` (keeps the place, removes content and photo). Deleted messages don't count as unread.
- Photos: `dmPhotos` (stills ≤500 KB, GIFs ≤2 MB), stored in one transaction with the message (`storeDm`; needs a replica set, and `readPreference: 'primary'`). Kept: newest 30 per pair and 30 MB per sender; 50 uploads a day. `photo.id` missing = no longer available. Site-wide limits: see the ended chats entry above.
- `/api/dm-photo/<id>` only for the two people while they're friends. Anything that deletes `dms` by `conv` must delete `dmPhotos` too. Reported photos: one copy in `reportPhotos`, admins only, 90 days.
- In `sendDm`, nothing after `storeDm` may throw except the unfriended check: the sender would send it again. Unfriending and account deletion delete the friendship first, then the messages. 2000 messages a day per account.
- Scroller: rows need `data-message-id` on the direct children of `Content` or the position isn't held when rows load above; the "older" row sits outside `Content`. Jumps in DMs are instant.
- No typing indicator: pokes don't say who sent them, and it would add load on the public relays calls depend on.
- Verified: review (7 findings, fixed) + E2E on memory DB. Not verified: Atlas transactions, Safari/real phones, Electron, screen readers. Known: stored text has no site-wide limit.

### 2026-12-23 — polish 2: links, multi-line, long press, invites, who's here, rejoin (Claude, via 2 agents)

- **Links** (`chat/links.ts`, `message-text.svelte`): http(s) only, text = destination, URLs with a username refused, 20 per message. Burble's own links open in the same window (a second Electron window would join as a second peer) and are plain text in the pop-out/bubble.
- **Composer** (`composer-input.svelte`): auto-growing textarea. Mouse: Enter sends, Shift+Enter new line. Touch: Enter is a new line. Viewport has `interactive-widget=resizes-content`.
- **Press and hold** on touch (`longpress.ts`, `message-menu.svelte`, `popover="manual"`: an `auto` one closes on the release of the press that opened it): react, Reply, Copy; Report in DMs. The old buttons stay focusable for screen readers.
- **Invite** shares or copies `/room/<code>`; the join box takes a pasted link from any origin, only the code is used (`room-code.ts`).
- **Who's here** (`people-list.svelte`, `chat/people.ts`): one row per `@username` even with several tabs; "N people here" counts other people only. A peer that sends no `hello` for 5s shows as "Unverified peer". `friend-action.svelte` is shared with the name menu.
- **Rejoin** chip on home for 25 min after I was last in a room (`last-room.ts`, localStorage per user id; `+page.server.ts` returns `userId`). The room 404 explains closed rooms and drops the entry.
- `room/[code]/+layout.svelte` keys the page on the code: going straight from one room to another (invite link in a chat) used to keep the old room connected under the new header.
- `openMenu` takes a getter: an attachment that reads the message re-attaches on every poll and drops the press.
- Toasts follow the composer's real height (`--composer-h`, `composer-height.ts`). The tab bar hides while typing on touch.
- Verified: review (10 findings, fixed) + E2E on memory DB (chat 45, rooms 46, review fixes 13). Not verified: real phones (long press, keyboard, share sheet), Safari/Firefox, Electron, Android bubble, screen readers.

### 2026-12-23 — polish 1: small bugs before new features (Claude, via 1 agent)

- **DM drafts** are kept per friend (`drafts` on the DM page, which is reused between chats; a Map, since `@constructor` is a valid username): a half-typed message used to follow you into the next chat. A failed send goes back to its own friend's draft.
- **Return after sign-in**: a signed-out full-page visit to a room, DM, /friends or /settings sets the `after_login` cookie (1h, httpOnly); the first `/` request by a verified user with a username consumes it (`gate()` in hooks). Strict path regex on read (`server/after-login.ts`). In-app navigations don't set it and `signOut` clears it, so the next account isn't sent to the last one's page.
- **Sign-up** shows why a field was refused. Sign-in never states password rules: a wrong length is "Invalid email or password".
- **Installed web app** no longer counts as the Android shell (manifest `start_url` was `/?source=twa`; flag renamed to `p2p_twa` / `p2p:twa` to clear old ones). It made Pop out leave the room.
- **Chats**: day separators (`chat/day.ts`), my own message always scrolls into view (`scroll-on-send.svelte`; the list otherwise only follows at the bottom), toasts sit above the composer (`data-composer`), the site banner no longer pushes it off screen (`--banner-h`), the room header is icon-only on phones so the code stays on one line.
- Known: a web app installed on Android before this may still show Pop out until Chrome refreshes its manifest.
- Verified: review + E2E on memory DB (sign-in 55 checks, chats 24). Not verified: real Google sign-in return, real phones, Android shell, installed iPhone app.

### 2026-12-23 — add friend from a room, code box takes the code as shown (Claude)

- Clicking someone's `@username` in a room (message header, voice strip) opens `person-menu.svelte`: Add friend / Accept friend request / Request sent / You're friends. It reuses the `addFriend` form through `.for(username)`, so all server rules apply. Relayed ("· earlier") names stay plain text: they're hearsay.
- In an `enhance` callback of a `.for()` form use the callback's own `form.result`: the `$derived` instance may have moved on to another person.
- Join box: hint is `PFA94 79MJ6`, and `joinRoom` strips spaces. Typing a code the way rooms show it used to lose its last character.
- Verified: review + E2E on memory DB (3 users, in-process relay: add, accept, refusal, switch person mid-request, keyboard, voice strip, 375/1280). Not verified: real phones, Electron pop-out.

### 2026-12-23 — phone polish: friend rows, room code box (Claude)

- Friends page below `md`: the Message button is icon-only (label kept for screen readers), so names have room. md+ unchanged.
- Home: the room code input is as tall as the sample code above it (44px), and keeps its large text on md+.

### 2026-12-23 — phone tabs slide, taller tab bar (Claude)

- Tab bar 56 → 64px; one number, `--nav-h` in `layout.css` (page padding, toasts and scroll padding use it).
- Between phone tabs both pages slide sideways, following the tab order (browser Back too): `onNavigate` sets `data-slide` on `<html>`, keyframes in `layout.css`. The attribute stays until the next navigation, else the page's own fade-in replays. Everything else (chats, md+) keeps the crossfade; reduced motion → no animation. Tapping the current tab animates nothing.
- The tab bar, call bar, site banner and toasts have their own `view-transition-name` on phones, so they stay put. A new fixed/sticky element needs one too, or it slides with the page.
- Verified: review + browser test on memory DB (directions, Back, reduced motion, 1280 unchanged, ring + banner + toast mid-slide, rapid taps). Not verified: real phones (smoothness).

### 2026-12-22 — phone bottom navigation bar (Claude, via 2 agents)

- Below `md`, `/`, `/friends` and `/settings` get a fixed tab bar (`bottom-nav.svelte`, rendered by the root layout): Home, Friends (unread badge / request dot), You (avatar → Settings). Not in rooms, DMs, admin, auth pages, error pages or `?overlay`. md+ unchanged (screenshots pixel-identical).
- Home on phones keeps a top row with the wordmark and the admin shield. Theme toggle and Sign out are in Settings on phones (`sign-out.svelte` shared with home). Back buttons on /friends and /settings are md+ only.
- The bar awaits nothing: it reads `friends()`/`getUser()` `.current` after mount, so a failed query can't take a page down or drop the badge (an `await` in a boundary's `failed` state stays failed). Keep the query object in its own `$derived`, or `.current` doesn't update.
- `layout.css`: toasts sit above the bar (overrides Ding's `.tst-slot`, no offset option; recheck when updating Ding), `scroll-padding-bottom` keeps focus out from under it, own `view-transition-name`.
- Verified: review + E2E on memory DB (320/375/767/768/1280, light/dark, badge live and after a failed refresh, sign-out from Settings, focus). Not verified: real phones, on-screen keyboard, TWA, Electron.

### 2026-12-22 — replies and @mentions in rooms (Claude, via 2 agents)

- **Reply**: optional `re` (message id) on chat, image metadata and history; no new trystero action, old tabs ignore it. The quote (`message-quote.svelte`) is always looked up in my own list — never accept quoted text or an author from a peer. Not found → "Message not available". Click jumps to the original.
- **Mention**: `@` in the composer suggests verified people in the room (`mentionAt`, `splitMentions`, `mentions` in `protocol.ts`; max 20 highlighted per message). Messages that mention me or answer mine get an emerald border; while the tab is hidden the title says "@sara mentioned you" / "replied to you" (live messages from verified peers only).
- Relayed history names that aren't a valid `@username` show as "Unverified peer"; quotes of relayed messages say "· earlier". `mergeMessages` also dedupes ids within one batch (first wins).
- Verified: review (8 findings, fixed) + E2E on memory DB with an in-process relay (reply, mention, keyboard/click, late joiner, pop-out snapshot/seed with a stubbed `window.desktop`, old client both ways before the last fixes). Not verified: real Electron pop-out, phone keyboards/IME, screen reader.
- Known: images aren't relayed, so replies to them read "Message not available" for late joiners; history relayed by a pre-deploy tab loses `re`. Test runs against public relays got this dev machine throttled: use the in-process relay in `.e2e/fun-sounds/`.

### 2026-12-22 — rooms show @usernames instead of names (Claude)

- Display names aren't unique, so room tickets now carry `@username` (`handleOf` in `server/social.ts`), and the room page's `me.name` too (it goes into history relayed to late joiners). Covers messages, typing, voice list, reactions, tooltips. No username → no ticket (403), page → `/welcome`. Friend calls and DMs keep display names.
- The `username` form schema accepts one leading `@` (typed the way it's shown); the inputs allow 21 characters.
- Verified: review + E2E on memory DB with three users sharing one display name (messages, typing, late-joiner history, friend request by `@name`, 403//welcome).
- Known: tabs from before the deploy show display names until reloaded (their tickets stay valid ≤24h, and could show a display name chosen to look like an `@username`); a rename or admin username reset shows in open rooms only after rejoining.

### 2026-12-22 — empty rooms delete themselves after 30 minutes (Claude, via 2 agents)

- Rooms get `expiresAt` (now + 30 min, TTL index), set on create/join/open and by `roomCheckIn`, which every open room page sends each 5 min and when the tab becomes visible/online again. Nobody in the room → no check-ins → deleted 25–31 min after the last person leaves.
- Rooms without `expiresAt` (made before this) keep the 30-day `lastUsedAt` rule until next opened, so the deploy deletes nothing.
- `roomCheckIn` never recreates a room (would undo an admin delete) and is in `OPEN_REMOTE`: blocked in maintenance, it would let occupied rooms expire.
- Room gone while people are still in it (device slept, admin delete): the P2P chat goes on, a notice says nobody can join or come back; pop-out, bubble and copy code are hidden (they'd reload into a 404).
- Verified: review + E2E on memory DB (real TTL deletion, old rooms, maintenance, two peers after deletion, overlay, 375/1280 light/dark). Not verified: real Electron/Android, a device actually sleeping.
- Known: a phone that suspends the tab for 30+ min counts as having left; tabs from before the deploy don't check in; closing a gone room's desktop pop-out lands on "Room not found" (needs a shell change).

### 2026-12-22 — reactions, typing dots, speaking glow, sounds (Claude, via 3 agents)

- **Rooms**: emoji reactions (fixed `REACTIONS` set in `protocol.ts`, chips under messages, one shared popover `reaction-picker.svelte`) and a "… is typing" line. Verified peers only, rate-gated. They're sent only to peers whose `hello` has `fun: true`: trystero queues unknown action types (64 per sender, 120s) and then drops that sender's images, so **any new trystero action needs a flag like this** or tabs from before the deploy lose images.
- **Speaking glow** (`speaking.ts`): Web Audio analyser on my mic and played peer streams in room voice and friend calls; never connected to the speakers; muted never glows.
- **Sounds** (`src/lib/sounds.ts`, synthesized, no files; user approved how they sound): pop for messages/DMs/friend requests, join/leave, ringtone, ringback. Settings → Sounds switch (localStorage, default on). One ringtone across tabs (Web Lock `burble:ring`, next tab takes over), none while another tab is in a call (`holdCall()`), one soft pop for a second caller. Rings capped at 45s. Unverified room peers make no sound.
- **Calls**: a tab showing a ring polls every 2s; accept/decline also poke my own inbox so my other devices stop; a poll in flight can't bring back a declined ring, a failed decline does.
- Verified: review (10 findings, all addressed) + E2E on memory DB: room (3 users, old and hostile clients), calls, multi-tab rings, blocked audio, light/dark 1280/375. Not verified: real microphone (`THRESHOLD` in `speaking.ts` untuned; tests used a tone), Electron, Android, a real screen reader.
- Known: late joiners and the pop-out don't get earlier reactions; the browser may keep the ringtone silent until the first click on the page; DM pops follow the toasts (silent while the tab is hidden); another device still rings while I'm in a call here.

### 2026-12-22 — Admin button on home (Claude)

- Admins get a shield button to `/admin` right of the home nav (`admin` flag from `+page.server.ts`; `/admin` and its functions still check on their own). On phones the admin's name is hidden in the nav to make room; long names truncate.

### 2026-12-22 — fix: admin sign-in during maintenance (Claude)

- Signing in on `/login` while still signed in to a non-admin account got a 503 in maintenance mode (only signed-out sign-in worked). The forms of the pages that stay up (`OPEN_REMOTE` in `hooks.server.ts`) are now exempt.
- Gotcha: for remote calls `event.url.pathname` is the calling page's path (from the `x-sveltekit-pathname` header), so the old `signOut` exemption never matched. Read the function name from `event.request.url`.
- Also closed (found in review): a signed-in non-admin could run any remote function in maintenance by sending `x-sveltekit-pathname: /api/x`, or any remote form by posting `/login?/remote=<id>`.
- E2E (memory DB): admin sign-in signed out and over a non-admin session, sign-out in maintenance, non-admins still get the maintenance page and 503s on other calls, both bypasses refused.

### 2026-12-22 — ASCII art on the maintenance page (Claude)

- Login panel animation moved to `src/lib/ascii.ts` (`startAscii`); `hooks.server.ts` inlines it into the raw maintenance HTML through `toString()`, so it must stay self-contained. Art is full-screen behind a centered card; no JS → card only. It measures the real glyph width (Consolas is narrower than 0.6em), redraws on resize under reduced motion, and drops to ~15fps above 10k characters.
- In-app navigation during maintenance already ends on that page (SvelteKit does a full load when `__data.json` fails). Open pages whose polling gets the 503 reload once (`src/lib/reload503.ts`, at most once per 30s, never without sessionStorage): `+error.svelte` and the DM page's `failed` snippet. No reload during a voice call (it reloads when the call ends) or while a DM is half-typed/sending (the text is shown as "Not sent").
- Known: navigating during a call while in maintenance is a full load, which ends the call.

### 2026-12-22 — toasts + desktop home link (Claude, via 2 agents)

- Own actions: friend request sent / accepted (Message action) / declined / cancelled / removed, username changed (skipped when `unchanged`). `errorMessage(e)` in `src/lib/errors.ts` for remote-function errors. addFriend/changeUsername `enhance` callbacks reset the form themselves and toast submit errors.
- Global watcher `src/lib/notify.svelte.ts` (diff logic in `notify-pure.ts`, tested) diffs successive `friends()` snapshots: new incoming request (View), my request accepted (Message), new DM while not on that DM and tab visible (Reply; one toast per friend id). Baseline only from a fetch started after the watcher becomes active (no burst on load or account switch). Polls every 30s on pages that don't already poll `friends()`. Never toasts about being unfriended. Off on auth pages and `?overlay=1`.
- Accept returns the requester's inbox topic (re-checked `areFriends`, as are sendDm/readPoke) → new `friend` poke → instant "accepted". Pending requests never get topics, so incoming requests arrive by polling (≤30s).
- Missed call: when a ring vanishes, `ringOutcome` (friend-gated, `callq` limit) says whether it expired unanswered or the caller cancelled; answered/declined elsewhere, unfriended or signed out → no toast.
- Offline toast after 2s offline (not on room pages, which have their own banner); "Back online" only if the offline toast showed.
- Desktop sidebar header: Burble logo links home (DM page had no way back on md+); aside shell matches.
- Verified: review (stale baseline, false missed-call, no-op username, form reset, double refresh, offline flapping, topic race — fixed) + E2E 14/14 + fix checks. Not run: ring expiry path (same server branch as cancel), leaving a room while offline.

### 2026-12-21 — release v1.0.1 (Claude)

- Desktop + Android shells load `https://burble.runs-on.dev`. Users sign in once on the new domain.

### 2026-12-21 — domain: burble.runs-on.dev (Claude)

- Site served at `https://burble.runs-on.dev` (runs-on.dev claim swapped `site` → `burble`; CNAME to the project's `*.vercel-dns-017.com`, `_vercel` TXT mirrored to `_vercel.runs-on.dev` by runs-on.dev). Email sends from `no-reply@burble.runs-on.dev` (Resend domain re-added; `EMAIL_FROM`, `BETTER_AUTH_URL` changed by the user in Vercel).
- Electron `PROD_URL` and Android `appOrigin` → burble (needs a release). The old `vercel.app` address keeps working and stays in `trustedOrigins` for shells before v1.0.1 — don't redirect it until they've updated (Electron opens other origins externally). Google sign-in from the old address fails once `BETTER_AUTH_URL` is burble (OAuth state cookie is per-domain); email sign-in works.

### 2026-12-20 — instant calls/DMs (Nostr pokes), relays, cold start + speed (Claude, via 4 agents)

- **Pokes**: each user listens on an ephemeral-kind Nostr subscription for topic `HMAC(secret, 'inbox:'+userId+':'+profiles.inboxSeed)`. Friend-gated mutations (startCall/acceptCall/endCall/sendDm, and dmThread when it advanced the read marker) return the friend's topic; the client publishes a content-free `{k:'call'|'dm'}` event (trystero's `createEvent`, throwaway key). Receivers only refetch authoritative queries (coalesced 2s/kind), so forged pokes can only cause refetches. Own topic comes from `incomingCall()` (re-listens on rotation); `removeFriend` rotates both seeds. Delivery check: self `ping` every 60s, no echo in 5s → treated as disconnected. Polls slow while connected (incomingCall 15s, callState 10s, DM thread 10s), fast otherwise; a failed/429 poll retries on the next fast tick. callq limit 120 → 300/min. Hidden tabs don't refresh the open thread (would mark read early).
- Latency (E2E, memory DB): ring 0.3s (was ~2.8s), accept/decline 0.3s, DM to open thread 0.3s (1.3s), sidebar preview 0.3s (5.3s), Seen 0.8s.
- **Relays**: rooms/calls/inbox use `RELAYS` (damus, nos.lol, primal, nostr.mom, snort + `relay.layer.systems`, the one overlap with old clients' trystero default pick — remove once everyone reloaded). ~10 default relays were dead. A spam test got this dev machine's IP publish-banned on damus.
- **Speed**: Mongo `maxIdleTimeMS` 60s; `vercel.json` `fluid: true`; `ensureIndexes()` (one `createIndexes` per collection, queued) instead of ~16 parallel createIndex at import (cold-start requests queued behind them); signed-out `/` redirects in `+page.server.ts`; `/login` HTML edge-cached 15s (+60s SWR) via `Vercel-CDN-Cache-Control` only for cookie-less/session-less GETs — **no per-user data may be added to /login or root layout load**; DM first paint shows server-rendered messages (inline scroll script, SSR only): 932 → 364 ms; call bar + sidebar lazy-loaded (−3–9 KB gzip per route).
- Verified: review (topic rotation, poke spam vs limits, Seen across DM switches, silent relays — fixed) + E2E. Not measured: cold starts on real Atlas.
- Known: pop-outs don't poke/listen (fast polls); my own other tabs get no pokes for my sends; a relay can link poke timing to a per-user topic; hidden tabs pick up a rotated topic when visible.

### 2026-12-20 — friends sidebar, friend voice calls, speed, sign-out fix (Claude, via 5 agents)

- **Sidebar** (md+): root layout wraps `/` and `/dm/[username]` (not `?overlay`) in a 300px `aside` + pane. Aside shell is server-rendered (no horizontal jump); `FriendsSidebar` (friends() list, avatars/online, preview, unread, requests row, search, error state) mounts only when `MediaQuery('(min-width: 768px)')` matches. One `friends()` poller: sidebar on desktop, home on mobile. Open chat's row counts as read. Mobile unchanged (Recent chats on home).
- **Friend calls**: DM header Call → ring (`calls` doc `{_id: pairKey, from, to, nonce, startedAt, acceptedAt?, ended?, expiresAt}`, 45s ring, TTL) → callee Accept (DM banner, or global pill polled via `incomingCall` every 5s) → both fetch `callTicket` (friends + accepted only) and join a per-call trystero room `callCode(secret, pair, nonce)` with voice on. `Room({ onlyUser: friendId })` treats peers with another ticket userId as unverified (own second device never counts). startCall is atomic (mutual calls connect; never overwrites an answered call). Decline → caller sees "Declined" (doc kept 10s with `ended`). Call tickets 10 min, refreshed every 5. Call survives client navigation; sign-out hangs up first; tab close best effort (ring expires 45s). Call bar: floating pill md+, in-flow strip below md (pages subtract `--call-bar-h`). Limits: start 20/10min, accept/end 60/10min, polls 120/min.
- **Sign-out 401 flash**: the unenhanced remote form redirected with `refreshAll`, re-running `friends()` without a session → 401 page, then a second navigation. Fixed with `signOut.enhance(async ({ submit }) => { await submit().updates(); })` (home + /welcome).
- **Speed**: `SsrBoundary` (`pending` only in the browser) so signed-in pages server-render their query data instead of skeletons + 2–3 follow-up requests (/ 949→373 ms content at 100 ms RTT; DM 964→846). Settings had a hidden SSR 500 (`value=` next to `.as()`), fixed. better-auth Mongo indexes (session.token/userId, account.userId, user.email, verification.identifier, rateLimit.key + TTL on expired session/verification) — sessions were full-scanned per request. `tailwind-variants/lite` in generated button/bubble (−8 KB gzip every page). Font preload tried and reverted (slower first paint).
- Verified: 2 reviews (call privacy/own-device/races fixed) + E2E on memory DB: sign-out frames, sidebar, calls (14 checks: no audio before accept, mutual, decline, expiry, own device, unfriend), room voice regression, 375/1280 light/dark.
- Known: no ringtone; hang-up/decline noticed by polling (≤3–5s); from the friend's side my second device is still "me"; session cookie cache not enabled (revocation delay).

### 2026-12-20 — release v1.0.0 (Claude)

- First 1.0: Burble rebrand (name, mark, icons, Figtree), voice chat in rooms (desktop mic permission), email verification, forgot password, admin panel. Windows + Android builds from the `v1.0.0` tag.

### 2026-12-20 — voice chat in rooms (Claude, via 3 agents)

- Opt-in voice in rooms, browser-to-browser (trystero `addStream`/`onPeerStream`, audio only, echo cancellation/noise suppression). Header: Join voice → Mute / Leave voice; strip shows "N in voice" with per-person mic/muted icon. `voice` action `{on, muted}` (`parseVoice` in `protocol.ts`, booleans only; "on" rate-gated, "off" always applied).
- Privacy: my mic goes only to peers that are ticket-verified AND announced voice (`#feed`/`#unfeed`, `removeStream` per target); announcements only to verified peers. I hear others only while in voice myself, and only verified peers that announced. Streams arriving before verification are held, played once verified; dead streams dropped.
- Join race: `#joining` + `#closed` — mic opened after the room closed is stopped. Voice ends on navigation/pop-out; controls hidden in `?overlay=1` (Electron pop-out, Android bubble).
- Electron: `media` permission allowed only from the app origin and only audio (video/screen still denied). Needs a desktop release to reach installed apps.
- Verified: security review + E2E (3 users, fake mic, memory DB): audio both ways (inbound bytes), non-voice peer receives 0 bytes, late joiner before/after verification, mute, leave stops sending, rapid join/leave → one mic track, navigate away mid-permission → mic stopped, mic failure toast, 1280/375 light/dark. Not verified: real Electron/Windows mic, Android, the "denied" message wording (headless gives a generic error).
- Known: a peer whose tab is closed abruptly stays listed in voice until trystero notices the disconnect (also true for "N here"). No speaking indicator, no voice in DMs. TURN creds expire after 24h (as for text).

### 2026-12-20 — fix: nav logo vertical alignment (Claude)

- Home nav logo sat in an inline `<a>`, so it aligned to the text baseline and rode ~6px high. Now a 36px flex box like the icon buttons (same edge gap on both sides); `Logo` svg is `block shrink-0`. Measured: logo, avatar and icon centers within 0.5px of the nav center (1280/375, light/dark).
- BIMI: `runs-on.dev` only allows `name`, `_name`, `_name.name` and `<selector>._domainkey` record names, so `default._bimi.site` can't be published there; `bimi.svg` stays for a future own domain. DMARC on `_dmarc.site.runs-on.dev` is `p=quarantine`.

### 2026-12-20 — BIMI logo for email inboxes (Claude)

- `static/bimi.svg`: the mark as SVG Tiny PS (version 1.2, `baseProfile="tiny-ps"`, `<title>`, solid square `#171717` background, no opacity/arcs/scripts/external refs; opacity layers pre-blended to `#727272`/`#b6b6b6`). Regenerate by hand if the mark changes.
- DNS (user does it): `_dmarc.runs-on.dev` → `v=DMARC1; p=quarantine; pct=100;` and TXT `default._bimi.site.runs-on.dev` → `v=BIMI1; l=https://<app>/bimi.svg;`. Yahoo/AOL/Fastmail show it; Gmail and Apple Mail also need a paid VMC/CMC certificate (`a=` tag).

### 2026-12-20 — brand: Burble, new mark, Figtree (Claude, via 2 agents)

- Name "P2P Chat" → **Burble** (to talk in a bubbling, run-on way); wordmark lowercase `burble`. Titles, OG/manifest/JSON-LD, emails, error/maintenance pages, Electron window titles, Android `app_name` + overlay permission text, APK asset name (`Burble-<ver>.apk`), README.
- Mark: two overlapping rounded squares (two peers), back 40% / front 70% opacity, shared part solid — one color + opacity, so it works in both themes and as the Android monochrome icon (`src/lib/assets/logo.svg`, 32×32; `Logo` component in home nav + login; favicon = dark tile). Icons regenerated from logo.svg: `electron/build/generate-icon.mjs` (Electron 1024, PWA 192/512/maskable) and `android/scripts/generate-icons.mjs` (adaptive foreground/monochrome, splash, widget preview; adaptive background `#171717`). Both center on the mark's bounding box (`BOX`), update it if the mark changes. `static/email-logo.png` (emails), `static/og.png` regenerated.
- Font Inter → Figtree (`@fontsource-variable/figtree`); emails list Figtree first in the system stack.
- **Kept on purpose:** Electron `productName`/`appId` (`P2P Chat`, `com.muhammadsadeed.p2pchat`) and Android package id — renaming productName moves Electron's userData folder (everyone signed out) and the Windows install folder; the installed shell still says "P2P Chat" in the Start menu until a planned migration. Vercel `EMAIL_FROM` display name must be changed by the user (`Burble <no-reply@site.runs-on.dev>`).

### 2026-12-20 — SEO + link previews (Claude, via 1 agent)

- Only `/login` is public, so: root layout sets description, Open Graph + Twitter tags (absolute `og:url`/`og:image` from `page.url.origin`), canonical on `/login`, `noindex` everywhere else (rooms, DMs, friends, settings, reset/verify, admin). `/login` title + `WebApplication` JSON-LD (static string via `{@html}`, lint-disabled on that line); home gets a `<title>`.
- `static/og.png` 1200×630 (backdrop pattern + sample room chat; regenerate if the brand changes). `robots.txt` and `sitemap.xml` are routes using the request origin (Disallow private paths, sitemap lists `/login`). `theme-color` light/dark, manifest description.
- Verified on dev (memory DB): tags on /login, noindex + no canonical on signed-in pages incl. after client navigation, sitemap/robots/og.png served, no console errors.

### 2026-12-20 — cleanup + design polish (Claude, unslop pass, via 2 agents)

- Removed `src/lib/actions/fallingLeaves.ts`, its home-page use and the `falling-leaves` dependency. Sign-up "Username" field relabelled "Name" (it's the display name; @username comes on /welcome).
- Polish (audit: little slop; kept palette, Inter, pill controls, login ASCII panel): login titles "Sign in" / "Create an account" instead of "Welcome back"; Create-room card shows what a code looks like (`PFA94 79MJ6` mono chip) instead of an empty band; unread friend row solid (`bg-card`, backdrop showed through `bg-primary/5`); Settings Name/Email in an "Account" card; card shadow `shadow-md` → `shadow-xs` (generated `ui/card`); DM/room bubbles get a tail corner (`rounded-br-md` mine / `rounded-bl-md` theirs, the chat-bubble signature); no trailing periods on short descriptions.
- Checked by before/after screenshots (memory DB, 2 users), light/dark, 1280/375.

### 2026-12-20 — sign-up: confirm password (Claude, via 1 agent)

- Sign-up tab gets Confirm password (same as /reset): live mismatch hint + Create account disabled; `signUp` refuses a mismatch server-side and strips `confirm` before `signUpEmail` (else better-auth could store it on the user). E2E: client state + Enter blocked, full sign-up (no `confirm` in user/account docs), mismatch via requestSubmit and no-JS POST refused (no user, no email), login tab unaffected, 375px light/dark.

### 2026-12-20 — reset: confirm password (Claude, via 1 agent)

- `/reset` has a Confirm password field: live "Passwords don't match" + submit disabled while it differs; `resetPassword` refuses a mismatch server-side (`invalid(issue.confirm)`) before touching the token. E2E: client state, matching reset, mismatch via `requestSubmit` and no-JS POST refused (hash + token unchanged), bad token, 375px light/dark.

### 2026-12-20 — email backdrop (Claude)

- Emails use the app's chat-bubble backdrop (`chat-backdrop.svelte`, dark colors) behind the card: rendered once to `static/email-bg.png` (400px tile shown at 200px, 4.6 KB) and set as `background` attr + inline `background-image` on the outer table (email clients don't render inline SVG). `codeEmail(origin, code)` now takes the origin like `resetEmail`. Outlook desktop and clients blocking images show the plain dark bg. If the backdrop component changes, regenerate the tile.

### 2026-12-20 — emails match the app (Claude)

- Verification-code and reset emails redesigned in the app's dark theme (`layout()` in `email-pure.ts`): `#0a0a0a` page, `#171717` card with hairline border, 24px radius, wordmark with a bubble mark, message as an incoming chat bubble (the backdrop motif), code in a mono well / light primary button + paste-able link. Table layout + inline styles for email clients; `color-scheme: dark` meta so clients don't invert it. Preheader text. Checked as rendered HTML at 640/375px, not in real clients (Gmail/Outlook may still restyle).

### 2026-12-20 — forgot password by email link (Claude, via 4 agents)

- `/forgot` (linked from login): email → `requestReset` (always `{ok}`, padded to 2s so timing doesn't reveal accounts) → better-auth `requestPasswordReset` mails a link to our `/reset?token=` page (`sendResetPassword`, `resetEmail()` builds the URL from the origin + a URL-safe token). `/reset` → new password → `resetPassword` → signed in. `revokeSessionsOnPasswordReset`: every other device signed out. Unverified accounts become verified (the link proves the inbox); Google-only accounts get a password. `/forgot`, `/reset` stay up in maintenance; `/reset` sends no referrer.
- Link, not a 6-digit code (first version used emailOTP codes): a code is per email, so a stranger could burn yours with 5 wrong guesses and a per-email guess cap became a lockout. Each request gets its own 24-char token (1h, single use); a stranger's request doesn't invalidate yours.
- Limits: request 60s cooldown per IP+email (new sliding `cooldown()` in `ratelimit.ts`, also used by the verify page's resend — fixed windows let two through across a minute boundary), 10/h per IP, 30/h per email (mail bombing); reset submits 30/10min per IP. Better-auth's HTTP `/request-password-reset`, `/reset-password` and `/email-otp/*` blocked (`HTTP_BLOCKED`).
- Sign-up and the verify page's resend also padded (same email-timing gap); pad is 2s.
- A successful reset deletes the user's other `reset-password:*` links (an older link requested by someone with inbox access could otherwise undo the recovery — found in E2E). `/reset` strips the token from the address bar; admin DB browser redacts `identifier` (verification ids hold live tokens); unverified legacy sessions can open `/forgot`, `/reset`; dev log prints the link.
- Verified: 2 security reviews + E2E on a throwaway memory DB: reset → signed in, other sessions out, old password refused, link single-use, older links dead after a reset, garbage/expired/missing token messages, existing vs unknown email both ≈2.01s (request + resend), sliding cooldown across a minute boundary, unverified account + legacy unverified session reset, token stripped from URL, better-auth reset/OTP HTTP routes 404, 375px light/dark, no console errors. Not verified: real inbox delivery, Google-only account reset.
- Seen, not fixed: home Sign out logs `navigation aborted` / skipped ViewTransition (two navigations to /login).

### 2026-12-20 — admin: bulk users, sessions, rooms, moderation, log, database, site (Claude, via 5 agents)

- Users tab: filters (verified, username, provider, joined after/before; URL params) + select → bulk sign out / delete (self and admins skipped, one log entry each; shared `deleteUserFully`, cleanup failure logged not thrown).
- New tabs: Sessions (all sessions, revoke one; never returns tokens; own session refused, id lowercased), Rooms (prefix search, delete one/bulk), Log (adminlog, action filter), Database (`admin-db.ts`: any collection, search by `_id` or field=value with string/ObjectId/number/bool coercion; field names `[A-Za-z0-9_.]` so no `$` operators; secret keys (token, password, *Token, value, nonce, otp, hash, code…) redacted in output and refused as search fields; deleteDoc refused for `user`, `account`, `adminlog`, `reports`), Site (`site.ts` doc `site/config`, 15s per-instance cache: banner {text, tone} shown on every page via root layout data, dismissible per session; maintenance {on, message}).
- Reports: "Delete message" on message reports (DM deleted, report resolved, `messageDeleted`).
- Maintenance (hooks, before the gate): non-admins get an inline 503 page (not `+error.svelte`: errors thrown in `handle` render `error.html`), data requests 503, signed-in non-admin remote calls 503 except `signOut` (by pathname segment only — a `?/remote=signOut` query exemption let any page bypass it). `/login`, `/verify`, `/api/*`, `/.well-known/*` stay up; signed-out remote calls (sign-in) work; admins unaffected. No sign-in link on the page (doesn't reveal admin).
- Verified: security review (all 22 admin functions gated, injection/redaction, no lockout) + E2E on a throwaway memory DB (4 users via UI): non-admin 404s incl. direct calls, filters + bulk, sessions (no token in any response), rooms, delete reported message, log filter, database redaction/search/refusals, banner, maintenance on/off incl. admin sign-in during maintenance. Bug found+fixed: banner Dismiss read `banner` after nulling it.
- Known: banner/maintenance lag up to 15s across instances; site config fails open (maintenance off) if the DB is down; user filters use `distinct` lists (fine at small scale).

### 2026-12-20 — email verification + username before using the app (Claude, via 4 agents)

- Email/password sign-up → `/verify` (6-digit code, better-auth `emailOTP`, 10 min, 5 tries, `resendStrategy: 'reuse'`) → `/welcome` (pick username) → app. Google sign-ups skip the code. Gate in `hooks.server.ts` (page requests only): unverified → `/verify?send=1&email=` (page auto-requests a code), no username → `/welcome`.
- Email via Resend REST (`RESEND_API_KEY`, `EMAIL_FROM`), domain `site.runs-on.dev` (DNS on runs-on.dev: `resend._domainkey` TXT, `send` + `rsend` CNAMEs, `_dmarc` TXT). Missing key in prod → sign-up fails with a generic error.
- Security review fixes: pre-hijack (someone signs up first with your email) — re-signing up an unverified email replaces the password (latest wins), and `verifyEmail` only works from the browser of the latest sign-up/sign-in (`pv` cookie ↔ hashed nonce in `pendingVerify`, TTL 1 day) or the user's own session. better-auth's HTTP `/sign-up/email`, `/sign-in/email`, `/email-otp/*`, `/verify-email`, `/send-verification-email` blocked (`ctx.request` set only for HTTP; our `auth.api.*` calls pass) so the remote functions' limits/binding can't be skipped.
- Limits: verify 10/10min per IP+email, 30/10min per IP; resend 1/min per email, 10/h per IP.
- Root `+layout.server.ts` load reads `url.pathname` so every client navigation hits the server gate (pages without a server load were otherwise reachable in-app). Svelte gotcha: `pattern="[0-9]{6}"` renders as `[0-9]6` (braces are expressions) — use `pattern={'…'}`; don't pass `value=` next to a remote form field's `.as()` spread (SSR 500 "Cannot redefine property: value").
- E2E against a throwaway `mongodb-memory-server` replica set (Atlas unreachable from the dev machine; no test accounts in prod), codes read from the dev log: sign-up → code → username → app, resend reuse/cooldown, 5-try limit, pre-hijack refused, unverified sign-in, gated legacy session auto-send, direct better-auth endpoints 404, Google redirect, rooms/friends/DMs, no redirect loops, 375px light/dark. Resend key verified separately (200 to Resend's test inbox). Not verified: a real email arriving in an inbox.

### 2026-12-20 — release v0.0.5 (Claude)

- Desktop: pop-out stays on top over fullscreen games, DM pop-out. Android APK rebuilt alongside.

### 2026-12-20 — desktop: pop-out stays on top over games, DM pop-out (Claude, via 2 agents)

- Bug (Windows, Roblox): clicking the game then the chat dropped the pop-out behind the game. The default always-on-top level ('floating') loses to borderless/fullscreen apps. `pinOnTop()` now uses level `'screen-saver'` + `moveTop()`, and `keepPinned()` re-asserts on blur/focus/show for the pop-out and the main window (the toggle uses the same level). Not verifiable on macOS; needs a Windows check with a game.
- DM pop-out: `overlay:open-dm` IPC (username regex) → shared `openOverlay(page, back)`; preload `desktop.overlay.openDm` (shell ≥ 0.0.5, feature-detected). `/dm/<u>?overlay=1` shows a drag bar (avatar, name, presence, back to full window) + messages + composer on the see-through panel. Nothing handed over (DMs are server-side); main window hides and comes back on the DM. Always-on-top toggle added to the DM and /friends headers.
- Fix (live since the reports change): own DM messages sat on the left and short ones wrapped — the report-flag wrapper had no `data-slot`, so the message's `self-end` skipped it, and the bubble's `max-w-[80%]` measured against a shrink-wrapped box. Wrapper now `max-w-[80%]` + `self-end` when mine; bubble `max-w-full`.
- E2E (Electron via Playwright on macOS + headless peer, cleaned up): DM pop-out frameless/transparent/on top, main hidden, chat both ways, stays on top after blur, toggle, back to full window, room pop-out regression, bad usernames refused; alignment at 1100/375px.

### 2026-12-20 — home: recent chats card (Claude)

- `friends()` entries get `last: {text (≤140 chars), mine, ts} | null` — newest DM per conversation via one `$group` aggregate, run alongside the unread query.
- Home page `RecentChats` card (`src/lib/components/recent-chats.svelte`, own component so its await stays inside the page's boundary): 5 newest conversations, avatar + online dot, relative time, "You: " prefix, unread bold + badge, links to the DM; empty state links to /friends. Home now polls `friends()` every 10s while visible (also keeps the nav unread badge fresh).
- E2E (3 users, cleaned up): empty state, live arrival without reload (~7s), reply preview, ordering, 600-char truncation at 375px, HTML shown literally, light/dark.

### 2026-12-20 — admin panel + reports (Claude, via 5 agents)

- Admins = better-auth user ids in env `ADMIN_USER_IDS` (comma-separated, lowercased; ids only — an unverified password sign-up could claim an email). `requireAdmin()` throws 404 for everyone else; `/admin` layout guard does the same (signed out too, no login redirect), so the panel's existence isn't revealed. Remote functions are checked individually (they're HTTP endpoints independent of the route guard).
- `/admin` Overview (counts + every collection's count/size), Users (search name/email/username, 25/page, detail with sessions/IP/UA, friends/rooms/report counts, last seen), Reports (open/resolved queue, resolve/reopen). Actions: sign out everywhere, reset username (profile deleted; old name held 30 days under `admin-reset` so nobody, incl. the user, can retake it), remove avatar, delete account (full cleanup; refuses self/other admins). Admin ids canonicalized (`userIdArg`) — an uppercased id passed ObjectId.isValid and skipped the admin check. Every mutation logged to `adminlog`.
- Reports (`reports` collection): "Report a problem" in Settings (bug + page + UA), report a user (friend row, DM header), report a DM message (flag on friend's messages; stores a snapshot of that one message only — admins never get whole conversations; reporter must be in the conversation and not the author). Reasons: spam/harassment/impersonation/inappropriate/other. 10/h per kind per user.
- Gotchas hit: remote-form hidden fields must be created with `form.fields.x.as('hidden', v)` (plain inputs → `form_field_unbound`); pages used 1-based page numbers vs 0-based server.
- Verified: security review (all admin functions gated, no XSS, no DM exfiltration via reports) + E2E 6/6 with 3 users (non-admin 404 incl. direct calls, search/detail, all report kinds + refusals, resolve/reopen, every admin action + cleanup, HTML in reports shown literally, light/dark). +4 unit tests (44).
- Known: reports have no retention/TTL (kept as evidence after account deletion, shown as "Deleted user"); admin reads aren't logged; revoke/reset/remove-avatar may target admins.

### 2026-12-20 — performance: functions next to the database, optimistic DMs (Claude)

- Cause of the sluggishness: Vercel functions ran in `iad1` (Washington) while Atlas is in Mumbai — ~200 ms per query, and pages/actions run 5–11 queries in sequence (home ≈ 1 s+ of DB time, sending a DM ≈ 2 s+). `adapter({ regions: ['bom1'] })` in `vite.config.ts` puts functions in Mumbai next to the cluster. If Atlas ever moves, move this too.
- DM send is optimistic (`sendDm(...).updates(dmThread(u).withOverride(...))`): the message shows instantly, input clears, no send-button spinner; on failure the text is restored and a toast shows.

### 2026-12-19 — read receipts + online indicator (Claude)

- Receipts: `dmThread` returns `seenUpTo` = the friend's `friendships.read.<friendId>` marker; the DM page shows "Seen"/"Sent" under my message when it's the last one. Marker is set when the friend's DM page fetches the thread (while their tab is visible, focused or not).
- Presence: root layout calls `heartbeat` (remote command) on mount, every 60s and on visibility change while visible (skipped on /login) → `profiles.lastSeen`, written at most every 30s, rate-limited 10/min. Online = seen within 90s (`ONLINE_MS`). `friends()` entries get `online` (accepted friends only; requests never reveal it); `dmThread().friend` gets `online` + `lastSeen`. Avatar shows a green dot; DM header shows "Online" / "Active Nm|h|d ago" / "Offline".
- Avatar component: size/text classes go on the outer wrapper (holds the dot).
- Known: no "hide my activity" setting; any visible app tab (room, pop-out, Android bubble) counts as online; a closed tab stays "online" up to 90s.

### 2026-12-19 — unread DMs (Claude)

- `friendships.read.<userId>` = newest message from the other side that user has seen; set by `dmThread` (conditional update, so the 3s poll writes only when something new arrived).
- `friends()` entries get `unread` (friend's messages newer than the marker; capped at 20 by DM retention); friends sorted unread-first.
- `/friends`: unread friend card tinted (`border-primary/40 bg-primary/5`) with a count badge, Message button turns primary; page polls every 10s while visible. Home nav Friends button shows the total unread count (request dot when none). Home count updates on load only.

### 2026-12-19 — settings: profile picture + username change (Claude, via 4 agents)

- `/settings` (avatar + name in home nav links to it): upload/remove profile picture, change username, name/email read-only.
- Avatars: browser crops to a centered square, 256×256 WebP (JPEG fallback; >25 MB refused before decode). Server: `z.file().max(200 KB)`, magic-byte sniff (png/jpeg/webp only, never SVG), stored in Mongo `avatars` `{_id: userId, data, type}`, served by `/api/avatar/<id>?v=<ms>` (immutable cache, nosniff, CSP `default-src 'none'`, CORP same-origin). `user.image` set via better-auth's internal adapter.
- `safeImage(v, ownerId)`: only the owner's own `/api/avatar/<ownerId>` or a `*.googleusercontent.com` https URL (Google sign-in) reaches an `<img>` — no showing someone else's avatar, no tracking pixels. better-auth's `/update-user` refuses `image` (auth `hooks.before`).
- Username change (`changeUsername`): 3 per rolling 30 days (`renames` dates on the profile), old name held 30 days in `usernameHolds` (TTL) so only the previous owner can reclaim it; hold re-checked after the write (race). `setUsername` also refuses held names.
- Avatars shown in home nav, friends list, DM header (`Avatar` component, falls back to the initial).
- Fixed: `social.remote.ts` exported a zod schema — SvelteKit throws at runtime on non-remote exports from `.remote.ts` (typecheck doesn't catch it). Schema moved to `social-pure.ts`. Route-set CSP no longer overwritten by the hook.
- Verified E2E (2–3 users, cleaned up): upload → WebP ~30 KB, headers, nav avatar without reload; txt/svg/gif/oversize rejected (also bypassing the client); remove; rename/held/reclaim/taken/limit; friend sees new name + avatar; update-user image → 400; light/dark. +3 unit tests (40).
- Known: server doesn't decode uploads, so a file with valid magic bytes but junk after them is stored (harmless: served as image with nosniff; UI falls back to the initial).

### 2026-12-19 — toasts: svelte-sonner → Ding (Claude)

- Replaced `svelte-sonner` (+ generated `components/ui/sonner`) with `@yusufceng1z/ding-svelte` 0.0.10 (MIT, zero deps, no install scripts; spring-animated toast that morphs in place). `<Toaster position="bottom-right" />` in `+layout.svelte`; theme follows the app's light/dark toggle via `toast.configure({ theme: mode.current })`.
- API mostly identical. Login's plain `toast(msg)` → `toast.error`. Desktop updater: `duration: Infinity` → `0` (sticky toasts get a close button automatically), download toast now shows a progress bar; Ding has no `onDismiss`, so "Update available" is offered once per version per session instead of "until dismissed".
- Verified: login error toast renders in light and dark, no console errors. Desktop updater toasts not exercised (need a real update).

### 2026-12-19 — database outage resilience (Claude)

- Second Atlas blip in 2 days: replica set briefly had no primary (2 secondaries, 1 unknown) → every signed-in page 500'd, recovered in ~2 min.
- Mongo client `readPreference: 'primaryPreferred'`: pages and sessions keep loading from secondaries while there's no primary; only writes fail.
- `hooks.server.ts`: a failing `getSession` (only the DB can cause it) returns 503 "temporarily unavailable"; `handleError` maps driver connectivity errors (`isDbDown` in `mongo.ts`) to the same 503 message, logs everything else.
- `src/error.html`: themed fallback page (system light/dark colors) with a "Try again" link, instead of SvelteKit's bare "500 Internal Error".
- Verified: dev server pointed at an unreachable DB + a signed session cookie → 503 page with the message. Read fallback not tested against a real no-primary state.

### 2026-12-19 — friends & DMs (Claude, via 4 agents)

- Usernames: `/friends` asks once for a unique @username (3–20 `a-z0-9_`, lowercase). Set once, never changed (a freed name could be taken to impersonate). Reserved names (admin, support…) refused. Stored in `profiles` `{_id: userId, username}` (unique index) — better-auth's tables untouched.
- Friends: add by username → request; receiver accepts/declines, sender can cancel; adding someone who already asked you (or simultaneous mutual requests) accepts. `friendships` `{_id: pairKey, users, from, status}`. Caps: 50 pending incoming, 500 friends. Home nav Friends button with a dot for pending requests.
- DMs (`/dm/<username>`, friends only): **stored server-side**, newest 20 per conversation kept (trimmed by `_id` on send). DM page polls every 3s while visible (Vercel has no websockets); stops on 401/404. Text only.
- Unfriending deletes the pair's DMs; deleting the account deletes profile, friendships, DMs (cleanup failure logged, not a 500). Names shown via `cleanName`.
- Limits: DMs 30/min, friend requests 30/h, accept/decline/remove 60/10min, username 10/h.
- Form errors use `invalid(issue.username(...))` — a returned `{error}` counts as success, which resets the form and refreshes every query (wiped the retyped input).
- Code: `src/lib/server/social.ts` (+ dependency-free `social-pure.ts`), `src/lib/social.remote.ts`, `src/routes/friends`, `src/routes/dm/[username]`. +8 unit tests (37).
- Review fixed: mutual-request 500, trim over-deleting on same-ms ties, DM orphaned by unfriend race, rename impersonation, unhandled poll rejections. E2E (3 users, real Mongo, cleaned up): usernames, requests/accept/decline/cancel, live DM both ways, HTML shown as text, 25 → 20 kept, non-friend blocked (UI + direct remote call), unfriend live, light/dark, race, stale accept. Not verified live: server refusing a username change (code path read only).

### 2026-12-18 — fix: Mongo client stuck after a failed connect (Claude)

- Prod 500s ("Topology is closed"): Atlas was briefly unreachable (`ReplicaSetNoPrimary`), the driver's failed auto-connect left a closed topology on the cached client, so every later query on that warm instance failed. `mongo.ts` now reconnects on `topologyClosed` (1s later, retries until Atlas is back). Reproduced with a simulated DNS outage: before stuck, after recovers on next query.

### 2026-12-18 — release v0.0.4 (Claude)

- First Android APK (GitHub Releases, signed in CI) alongside the Windows build.

### 2026-12-18 — Android app: TWA + widget + chat bubble (Claude, via 2 agents)

- `android/`: TWA (android-browser-helper) opening `<origin>/?source=twa`; origin set once in `android/gradle.properties` (`appOrigin`). Version from `package.json`. minSdk 26, targetSdk 35, compileSdk 36 (browser-helper 2.8 needs it).
- Home-screen widget: "New room" / "Join room" → `/?action=create|join` (home page auto-creates once / focuses code box).
- Floating chat bubble: room "Pop out" on Android mints a 60s one-time handoff token (`mintHandoff`, sha256 stored, TTL index), opens `p2pchat://bubble?room=&handoff=`. Foreground service shows draggable bubble + WebView panel loading `/api/handoff` with `X-P2P-Bubble: 1` (header gate so a plain link can't log someone into another account), which sets a better-auth session cookie and redirects to `/room/<code>?overlay=1`. Drag-to-close, collapse keeps the connection.
- Web: `manifest.webmanifest` + icons, `/.well-known/assetlinks.json` from `ANDROID_CERT_SHA256` (unset → TWA shows URL bar).
- CI `build-android.yml`: on `v*` tags builds signed APK from `ANDROID_KEYSTORE_BASE64` / `_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD`, uploads `P2P-Chat-<ver>.apk` to the release.
- Verified: gradle build + lint, emulator (Android 15) launch, widget, bubble UI/keyboard/collapse/close, bad links rejected, permission flow; web E2E 32/32. Not yet: real handoff → room end-to-end (needs deploy).
- Gaps: file picker can't open in the bubble (images display only). Any app/page can fire a `p2pchat://` link with someone else's fresh token → bubble signed into that account (needs overlay permission + 60s window).

### 2026-12-18 — images & GIFs (Claude)

- Send images by the attach button, paste, or drag-and-drop onto the chat. PNG, JPEG, GIF, WebP only.
- Still images are re-encoded in the browser (WebP, max 2048px edge) before sending: smaller, and strips EXIF/GPS. GIFs go as-is (keep animating), max 5 MB.
- Wire: `image` action, raw bytes + metadata `{id, ts, w, h}`. Receiver refuses before transfer if > 5 MB or the peer exceeds 10 images/min (trystero `onReceive`), then checks magic bytes (`sniffImage`; SVG never accepted) and renders only local `blob:` URLs. URLs are revoked when messages are trimmed or the room closes. `maxReceiveBytes` 2 → 6 MiB.
- Images aren't relayed to late joiners (text history only). Pop-out handoff carries the last 20 images.
- UI: images sized to fit 320×320 with their aspect ratio (no layout jump), sending spinner, full-size viewer (click / Esc), drop overlay.
- +3 unit tests (23). E2E 9/9: PNG via picker (arrives as WebP, 1200×600), GIF via drop (stays GIF), SVG-as-PNG rejected, 6 MB GIF rejected, viewer, text after images.

### 2026-12-18 — release v0.0.3 (Claude)

- Desktop release with the pop-out chat window (button needs shell ≥ 0.0.3).

### 2026-12-18 — desktop pop-out chat (Claude)

- Room header gets a "Pop out chat" button (desktop only, needs shell ≥ 0.0.3). Opens a frameless, see-through (panel at 75%), always-on-top window at `/room/<code>?overlay=1` showing only messages + composer, with a thin drag bar (status dot, "back to full window").
- Main window hides and loads `/` meanwhile, so the user is one peer, not two. Closing the pop-out (button or OS) reloads the room in the main window and shows it.
- Messages carry between windows via main-process memory (`overlay:open` / `overlay:close` / `overlay:take-handoff`), never disk; `Room.seed()` sanitizes them like peer input.
- E2E (Electron + a browser peer): 11/11 — button shows, main hidden, overlay on top, messages carried both ways, no room code shown, transparent background, peer sees one person, chat both ways.

### 2026-12-18 — room redesign, loading states, motion (Claude)

- Room page is one full-height chat window: header (code chip `JJQKX DP79T` that copies on click, connection dot + status, always-on-top, Leave), messages, composer docked inside. Edge-to-edge on mobile.
- Messages from the same sender within 2 min group under one name + time; own messages right in primary, others muted. Empty state is an invite with copy button; failed join has "Try again".
- Status dot: amber pulsing = connecting, green = peers here, grey = waiting, red = offline/failed.
- Buttons: while `loading`, the spinner replaces the leading icon (`data-loading:[&>svg]:hidden`) instead of sitting beside it. `transition-all` → named properties.
- Motion: page crossfade via View Transitions (`onNavigate` in `+layout.svelte`, keyframes in `layout.css`), messages fade+rise 180ms, one entrance on home/login/room. All off under `prefers-reduced-motion`.

### 2026-12-18 — release v0.0.2 (Claude)

- Desktop release with the Electron hardening (permission denial, navigation/popup guards on every window).
- CI build step gets placeholder env vars (SvelteKit validates env at build time). Merged `main`'s release-existence check with the tag-only publish gate.

### 2026-12-18 — agent-run E2E + fixes (Claude)

- **E2E (headless Chromium, real Mongo + signaling, 3 test accounts, cleaned up after)**: 13/13 pass — signup, generic wrong-password error, 10-char room codes, lowercase join, verified names both ways, late-joiner history deduped, legacy 6-char room, malformed code → 404, security headers, offline banner, peer-left status, sign-in limits (10 per IP+email / 20 per IP), light mode. Peer flood not tested.
- **Electron smoke (Playwright `_electron`)**: 16/16 after fix — permissions denied (mic/cam/notifications/geo), clipboard write ok, external/`file:`/`smb:`/lookalike navigation blocked, Google allowed, bridge forbidden off-origin, single instance.
- Fix: popups skipped the navigation/window-open guards (were only on the main window) → moved to `app.on('web-contents-created')`. Clipboard permission checked against the requesting frame, not the top page.
- Fix: rate-limited forms (sign-in/up, create/join room) return `{ error }` (toast/inline) instead of replacing the page with a bare 429. `overLimit()` for forms, `rateLimit()` (throws) for loads/commands.
- Added themed `src/routes/+error.svelte`. Home copy no longer says "6-character".
- Seen, not fixed: trystero's default relay list includes dead relays (`relay.aarpia.com`), so console noise; clicking "Sign up" before hydration does nothing.

### 2026-12-18 — production hardening (Claude, via 3 audit agents)

**Server**

- Rate limits (Mongo, shared across instances): sign-in 20/10min per IP + 10/10min per IP+email (email-only key would let strangers lock owners out), sign-up 20/h per IP, room create 20/h, join + room page 30/10min, ticket 60/10min per user. better-auth HTTP limiter switched from per-instance memory to `database` storage.
- Room codes 6 → 10 chars (50 bits); alphabet now 32 chars (added `L`) so no modulo bias. Old 6-char rooms still open. Room page rejects malformed codes before hitting the DB.
- Sign-in errors are generic ("Invalid email or password"); non-better-auth errors logged, not shown.
- Mongo client cached in prod too (warm serverless reuse), pool capped at 10.
- `localhost:5173` trusted origin only in dev. Security headers: `X-Frame-Options`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`.
- Deleting an account deletes the rooms it owns; a session older than 24h gets "Sign in again" instead of a 500 (better-auth freshness check). No UI calls `deleteAccount` yet.

**Client (P2P)**

- `maxReceiveBytes` 2 MiB (default was 256 MiB per frame → tab OOM). Per-peer limits: 20 chats/5s, 3 history frames/min. One `hello` per peer.
- Late-joiner history no longer dropped by a race: history waits for that peer's ticket verification.
- Dedupe set bounded. Names strip control/bidi chars. `crypto.randomUUID` fallback for non-secure contexts.
- Ticket refreshed every 12h. Status shows offline and "connection dropped" states. Message list `role="log"`, status `role="status"`. Can't send before the room is ready.
- +4 tests (20 total).

**Deploy / desktop**

- New `ci.yml` (check, test, lint, build on Node from `.nvmrc`). `engines` + `.nvmrc` (24). Frozen lockfile in CI.
- Windows release workflow publishes only from `v*` tags (manual branch runs build artifacts only), since releases auto-update every client.
- Electron: denies all web permissions except clipboard write on the app origin; `will-navigate` keeps the window on app/Google origins and opens the rest externally.
- `.env.example`, README rewritten. Prettier ignores build dirs and generated `components/ui`.

### 2026-12-18 — follow-up: gaps closed (Claude)

- **Verified peer names**: server-signed Ed25519 tickets bound to room + trystero peer id (see "How identity works"). New `roomTicket` remote command, `src/lib/server/tickets.ts`, `ticketKey` in room page data.
- **History for late joiners**: on peer join, each peer sends its last 100 messages (`history` action). Receiver accepts only from verified peers, dedupes by wire id, sorts by time, clamps future timestamps.
- **Room expiry**: rooms get `lastUsedAt` (set on create/join/open); TTL index deletes rooms idle 30 days. Old rooms without the field get it on next open.
- **Tests**: `bun run test` — 16 unit tests for sanitizers, merge/dedupe/cap, and tickets (valid, tampered, replayed, wrong room, expired, wrong key, junk). Added `@types/bun`, `bun` in tsconfig `types`.
- **Lint**: scoped eslint-disable for generated link button; `bun run lint` on `src`/`electron` is clean.
- **E2E verified** (headless Chromium, 3 accounts, real signaling): signup, create/join (lowercase code), peers connect, messages both ways, verified names, light-mode room, leaves behind UI, late joiner gets deduped history. 17/17 passed; test accounts deleted after.
- UI: room message input uses default input style (was invisible on white in light mode); "· earlier" label spacing; "Couldn't join" state if ticket fetch fails.

### 2026-12-18 — audit & fixes (Claude)

**Bugs**

- Home: page content was outside `<svelte:boundary>`, so the skeleton `pending` snippet never rendered. Content moved inside.
- Home: `fallingLeaves` action passed the DOM node as options → full-page canvas at z-index 9999 drawn over the UI; also leaked if unmounted before the lazy import resolved. Rewritten against the real `falling-leaves` API, typed, rendered on its own background layer. Import path fixed (was failing `bun run check`).
- Room: peer-supplied message `id` used as keyed-each key — duplicate/malicious id crashed the page. Ids now minted locally.
- Room: unbounded peer text/name, non-string text, unhandled `send` promise rejections. Now capped (4000 chars text, 40 name, 500 messages kept) and errors caught.
- Room: hardcoded `#131313`/`#0a0a0a` broke light mode → theme tokens. `h-screen` → `h-dvh` (mobile browser bars).
- Auth: sign-in/up redirected as if successful when a non-`Error` was thrown. Now returns an error. Sign-up name trimmed, max 40.

**Security**

- Electron: popup allow-list used `startsWith` (`https://<app>.vercel.app.evil.com` passed). Now exact origin match.
- Electron: `shell.openExternal` accepted any scheme (`file:`, `smb:`…). Now http(s) only.
- Electron: IPC handlers reject calls from non-app origins (window navigates to Google during OAuth).
- Electron: single-instance lock; second launch focuses existing window.
- Auth cookies `sameSite: 'none'` → `'lax'` (app is first-party everywhere; blocks cross-site POST). Removed unused `myapp://*` trusted origin.

**UX**

- Room: connection/peer status text ("Connecting…", "Waiting for others", "1 peer"), peer names on hover, empty-state message, copy-code toast + fallback, send disabled when empty, `<title>`, message wrapping.
- Home: sign-out button has accessible label; join placeholder no longer shows `1` (not in code alphabet).
- Login: ASCII animation skips drawing while its panel is hidden (mobile); removed dead commented code and unused `.caret` CSS.

**Housekeeping**

- `bun.lock` now includes `falling-leaves`; removed stray `package-lock.json`.
- Cleaned stale comments in `hooks.server.ts`, `mongo.ts`, `rooms.ts`.
