# GameVault Web Frontend

React 19 + Vite + Tailwind (v4) powered frontend for the GameVault platform.

## Tech Stack

- PNPM
- React
- TypeScript
- Vite
- Tailwind CSS, Tailwind UI-Kit & Tailwind Components
- Tauri
- React Router

## Setup

`pnpm install`

## Scripts

- dev/start: Run local development server
- build: Production build
- preview: Preview production build locally
- lint: Run ESLint

## Notes

The project was migrated from a basic Vite template; most custom styling now relies on Tailwind utilities with a small set of extended theme tokens.

## Authentication Integration

The UI has been reconnected to the original authentication and user management logic:

- `AuthProvider` (`src/context/AuthContext.tsx`) handles login, token refresh, persistence, and exposes `authFetch` for authorized requests.
- `Login` component now performs real login against a GameVault backend and redirects to `/library` on success.
- Route guards in `src/main.tsx` prevent unauthenticated access to dashboard pages and redirect authenticated users away from the login screen.
- Admin Users page (`src/pages/Administration.tsx`) fetches real users and supports activation toggling, role changes, deletion and recovery through `useAdminUsers` (`src/hooks/useAdminUsers.ts`).

Persistence keys:

- `app_refresh_token` (refresh token)
- `app_server_url` (last used server base URL)

## Dev Autologin

Create `gamevault-frontend/.env.local` for dev-only automatic basic login:

```env
VITE_DEV_AUTOLOGIN=true
VITE_DEV_AUTOLOGIN_SERVER=https://example.gamevault.tld
VITE_DEV_AUTOLOGIN_USERNAME=devuser
VITE_DEV_AUTOLOGIN_PASSWORD=devpassword
```

- `.env.local` stays local because `*.local` already ignored.
- Autologin runs only in Vite dev mode and only when no refresh token exists yet.
- Login page reuses stored server URL, so failed refresh or failed dev autologin still lands on right server.
- Restart `pnpm dev` after changing env file.

Uncheck "Remember me" on login if you want the refresh token removed right after authenticating (session-only access token).

If backend endpoints change, update the paths in `AuthContext` and the admin hook.

## GameVault+ tab

The web UI and the desktop app have a GameVault+ page at `/gamevault-plus`,
opened from the sidebar GameVault+ button. The page always renders: no server
setting or admin toggle hides it or switches GameVault+ off. Phalcode login and
subscription state control which users get the premium features.

Sign-in runs against the central Phalcode login broker in the Customer Backend.
The app only talks to the GameVault backend's same-origin `/api/plus` routes;
Phalcode tokens never reach the app or the GameVault server. The GameVault+
backend module ships with the GameVault server. There is no separate service, no
`.env` and no server configuration. A valid subscription is cached on the server
(encrypted HttpOnly cookie plus a key persisted in the database), so it keeps
working while the server is offline and across restarts.

**Web** – the browser sends the server's HttpOnly session cookie with the
requests and opens the sign-in in a popup window.

**Desktop (Tauri)** – the webview runs on its own origin (`tauri://localhost`),
so it can neither send nor read a cookie of the GameVault server, and the server
rejects state-changing requests from a foreign origin. `src-tauri/src/plus.rs`
therefore performs the same `/api/plus` requests natively: it keeps the licence
in its own cookie jar (`gamevault-plus.json` in the app data directory), so the
state survives app restarts and the cached subscription keeps showing while
Phalcode cannot be reached. Sign-in still runs in a real window: the Phalcode
window is cancelled at the server's `/api/plus/handoff` redirect and that
request is replayed with the desktop's own transaction cookie, so the licence
lands in the app instead of a browser profile. Logging out follows the Phalcode
end-session page in a hidden window, which ends the single sign-on the sign-in
window created.

Local development:

```bash
# GameVault backend on http://127.0.0.1:8080 with the plus module
pnpm dev            # web app on http://localhost:5173, proxies /api/plus
pnpm tauridev       # desktop app against the same backend
```

On Windows a dev build does not replace the `gamevault://` handler of an
installed GameVault, so cold-start links keep opening the installed app
(otherwise the scheme would point at `target\debug\app.exe` after the dev
session, opening a console and the unavailable Vite URL). To test OS-level
deep links against the dev build, start it with
`GAMEVAULT_FORCE_DEV_DEEPLINK=1` — this overwrites the user registration while
it runs. Alternatively, launch `target\debug\app.exe "gamevault://..."` while
the dev app is running; the URL is forwarded to it.

The broker URL is a Phalcode constant. For local work or an internal test
deployment against the test broker, the backend accepts an optional
`GAMEVAULT_PLUS_BROKER_URL` override; operators never need to set it.

## Discord Rich Presence (desktop)

The desktop app can show the game the playtime tracker sees running on the
user's Discord profile. It is off by default and is switched on or off on the
**Discord card of the GameVault+ tab** in the desktop app.

- It is a GameVault+ feature. The UI reports the subscription state to the
  native side (`set_discord_presence_entitled`); the presence only runs while
  both the switch and the subscription are active, and it clears when either
  goes away or the tracker confirms the game is gone (up to two minutes, the
  same launcher grace the playtime tracker uses).
- `src-tauri/src/discord_presence.rs` publishes through Discord's local IPC
  socket (named pipe on Windows, Unix socket on macOS/Linux, Flatpak path
  included) and reuses the GameVault Discord application id from GameVault 1,
  so the card reads "GameVault". It shows the game title and the
  "What's GameVault?" button, like the old desktop client.
- The Discord card shows whether Discord is reachable and which game is
  currently shared, so a silent Discord or a switched-off presence is visible
  instead of guessed.
- Nothing leaves the machine and the GameVault server is not involved.

## Steam Library Sync (desktop)

The desktop app can add installed games to the Steam library as **non-Steam
games**. Steam launches the shortcut, which opens GameVault and starts the game
through its normal launch path, so custom launch options still apply. It is off
by default and is switched on or off on the **Steam card of the GameVault+ tab**
in the desktop app.

- It is a GameVault+ feature. The UI reports the subscription state to the
  native side (`set_steam_shortcuts_entitled`); the sync only writes while both
  the switch and the subscription are active, and it removes the GameVault
  entries when either goes away. Uninstalled games are removed on the next sync.
- `src-tauri/src/steam_shortcuts.rs` writes Steam's binary `shortcuts.vdf` for
  the active Steam account (`MostRecent` from `loginusers.vdf`, else the most
  recently used `userdata` folder). It supports native Steam, Flatpak and Snap
  on Linux, the default location on macOS, and the Steam install path from the
  Windows registry.
- Only entries whose `Exe` is a `gamevault://start?gameid=` link are managed;
  every other shortcut is preserved byte-for-byte. The first change creates
  `shortcuts.vdf.backup` next to the file, and writes go through a temporary file
  so an interrupted write cannot corrupt Steam's list.
- Covers and backgrounds come from the app's offline image cache and are
  converted to the PNG files Steam uses for grid artwork. Games without cached
  art still get a shortcut; the artwork is filled in on a later sync.
- Only installations owned by the current server are synced, because the
  shortcut carries a game id and nothing else.
- Steam reads the shortcut list at startup: **restart Steam after enabling the
  sync** to see the games. Like GameVault 1, changes written while Steam is
  running can be overwritten when Steam rewrites its config.

## Client APIs (desktop)

The desktop app implements the [GameVault client APIs](https://gamevau.lt/docs/gamevault-plus/client-apis/)
for third-party integrations: command-line actions, `gamevault://` URIs and a
Windows named pipe. All entry points use the same action set and end up in the
same handler, so a link works identically whether it came from the OS, a
terminal or another program.

### CLI

```
gamevault.exe                                 # open GameVault (show)
gamevault.exe show --gameid=3                 # open a game page
gamevault.exe install --gameid=3              # start the download
gamevault.exe uninstall --gameid=3            # uninstall (asks for confirmation)
gamevault.exe start --gameid=3                # launch, installing it first if needed
gamevault.exe start --gameid=3 --minimized=false
gamevault.exe start --gameid 3 --autoinstall false
gamevault.exe help / help start / version     # dialogs, the app has no console
```

Options accept `--key=value` and `--key value`. `--minimized=false` brings the
window forward; a plain `start` never does. The legacy `--uridata "<uri>"`
argument is still accepted, and CLI arguments of an already running app are
forwarded to it.

### URI

```
gamevault://show
gamevault://show?gameid=3
gamevault://install?gameid=3&versionid=9      # used by the web UI's "download via client"
gamevault://uninstall?gameid=3
gamevault://start?gameid=3&autoinstall=false
```

Links received before login are remembered and applied afterwards, like
ordinary deep links.

### Named pipe

Other programs can send a URI to the pipe `GameVault` and read one line back
for queries. The C# client example from the docs works unchanged.

```
gamevault://query?query=exists&gameid=3
gamevault://query?query=installed&gameid=3
gamevault://query?query=downloaded&gameid=3
gamevault://query?query=getname&gameid=3
gamevault://query?query=getinstalldirectory&gameid=3
gamevault://query?query=getappversion
gamevault://query?query=getserverurl
gamevault://query?query=isloggedin
gamevault://query?query=getallgames             # Base64 of the server's JSON game list
```

Queries answer `True`/`False`, the requested value, or an `error: …` string.
The pipe is Windows-only (GameVault 1 was too); the CLI and URI actions work on
every desktop platform.

`install` and `uninstall` calls are a GameVault+ feature, like in GameVault 1:
without an active subscription the GameVault+ checkout opens instead, and
`start` only auto-installs for subscribers (otherwise it opens the game page).
Installs started from the app's own UI are not affected. Uninstall requests
always go through the normal confirmation dialog.

## Desktop Auto-Updates

The desktop app (Tauri) updates itself from GitHub Releases.

**Channels** – switchable in **Settings → Desktop → Update channel**:

| Channel    | Branch    | Feed                                       |
| ---------- | --------- | ------------------------------------------ |
| `stable`   | `master`  | `releases/latest/download/latest.json`     |
| `unstable` | `develop` | `releases/download/unstable/unstable.json` |

The choice is persisted in `localStorage` (`gv_update_channel`).

**How it works** – on startup or via `Check for updates`, the frontend calls the Tauri updater through Rust commands in `src-tauri/src/lib.rs`. The app confirms with the user, downloads, verifies the signature, and installs. If the feed is not published yet, it falls back to the GitHub release page.

**Versioning** – stable uses the plain `package.json`/`Cargo.toml` version. Unstable builds get a CI-generated unique version `17.0.0-unstable.<run>.<attempt>` (same semver core, only the `unstable` suffix bumps), injected into both the web and Rust builds and into the feed.

**CI** – `.github/workflows/deploy.yml` builds signed updater artifacts per OS (`.exe`+`.sig`, `.app.tar.gz`+`.sig`, `.AppImage`+`.sig`), merges them into `updater-channels.json`, and derives `latest.json` / `unstable.json`. Stale `unstable` assets are cleaned up automatically.

**Required GitHub config** – under **Settings → Secrets and variables → Actions**:

- Variable `GV_TAURI_UPDATER_PUBKEY` (public key content)
- Secret `TAURI_SIGNING_PRIVATE_KEY` (private key content)
- Secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (optional)

Generate the keys once with `cargo tauri signer generate -w ~/.tauri/gamevault-updater.key`. Keep the private key and password safe — losing them breaks updates for existing installs.

**Local builds** – a normal `tauri build` produces no updater artifacts. To create them locally, build with the release config and signing env (`pnpm tauri build --config src-tauri/tauri.release.conf.json`). CI uses `src-tauri/tauri.release.generated.json` with the pubkey injected, since the Tauri bundler requires `plugins.updater.pubkey` in the parsed config.

**Linux AppImage media support** – `bundle.linux.appimage.bundleMediaFramework` is enabled, which makes the bundler copy the GStreamer plugins installed on the _build machine_ into the AppImage (they end up in `usr/lib/gstreamer-1.0`). A local AppImage build therefore needs `gstreamer1.0-plugins-base`, `gstreamer1.0-plugins-good` and `gstreamer1.0-plugins-bad` installed (the same packages CI installs); without them the AppImage ships without audio/video support and WebKitGTK logs `GStreamer element ... not found`.
