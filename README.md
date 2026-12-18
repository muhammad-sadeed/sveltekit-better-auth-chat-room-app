# P2P Chat

Authenticated peer-to-peer chat rooms. The server handles sign-in and room codes; messages go browser-to-browser over WebRTC (trystero) and are never stored server-side.

## Setup

Requires [bun](https://bun.sh) and Node 22 or 24 (see `.nvmrc`; `adapter-vercel` rejects other versions).

```sh
bun install
cp .env.example .env   # fill in MongoDB, BETTER_AUTH_SECRET, Google OAuth
bun run dev
```

Google OAuth redirect URI: `<BETTER_AUTH_URL>/api/auth/callback/google`.

## Scripts

| Task       | Command         |
| ---------- | --------------- |
| Dev server | `bun run dev`   |
| Typecheck  | `bun run check` |
| Unit tests | `bun run test`  |
| Lint       | `bun run lint`  |
| Build      | `bun run build` |

CI (`.github/workflows/ci.yml`) runs all of these on every PR and push to `main`.

## Deploying (Vercel)

Set the env vars from `.env.example` in the Vercel project and Node 22/24 as the runtime. For reliable connections across networks, run a TURN server (coturn with `use-auth-secret`) and set `TURN_URL`/`TURN_SECRET`.

## Desktop app (Electron)

The desktop app is a thin Electron shell that loads the deployed web app directly — the hosted Vercel deployment is the backend, so all `/api/auth`, remote-function and OAuth traffic hits it and **no secrets are bundled into the desktop app**.

```sh
# develop with HMR (vite dev + Electron window against the local backend)
bun run electron:dev

# run the desktop app (loads the deployed app)
bun run electron:start

# package a macOS .dmg into dist-electron/
bun run electron:dist
```

The loaded URL defaults to `https://sveltekit-better-auth-chat-room-app.vercel.app` and can be overridden with the `DESKTOP_APP_URL` environment variable.

### Packaging

```sh
bun run electron:dist        # macOS .dmg
bun run electron:dist:win    # Windows: NSIS Setup.exe (x64, cross-built from macOS)
bun run electron:dist:all    # both platforms
```

Artifacts land in `dist-electron/`. The app icon is generated from `src/lib/assets/favicon.svg` by `bun run icon` into `electron/build/icon.png`.

### CI (Windows exe)

`.github/workflows/build-windows.yml` builds the Windows exes on a real Windows runner on every `v*` tag (or manual dispatch) and uploads them as artifacts — the most reliable way to produce Windows builds.

The packaged apps are unsigned unless you configure code signing (see [electron-builder docs](https://www.electron.build/code-signing)); expect a SmartScreen warning on Windows and a Gatekeeper notice on macOS.
