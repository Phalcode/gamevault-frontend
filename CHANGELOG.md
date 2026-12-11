# GameVault Frontend Changelog

## 17.3.0

### Changes

- [#17](https://github.com/Phalcode/gamevault-frontend/issues/17) Library covers now show the install type when the game has a clear setup or portable type.
- GameVault+ is available on every GameVault server and cannot be switched off by a server setting. Phalcode login and subscription control access; sign in, check the subscription, recheck it, manage billing or subscribe from the GameVault+ tab.
- GameVault+ sign-in now uses the central Phalcode login broker. A valid subscription is cached on the server, so the GameVault+ page keeps working while the server is offline or after a restart.
- GameVault+ sign-in closes its window after the handoff and refreshes the tab that opened it. Previously the sign-in window could end up on the GameVault+ page while the original tab still showed "Sign-in was cancelled".
- Logging out of GameVault+ now ends the Phalcode session and removes GameVault+ access on this server. The Phalcode account portal is signed out as well; you can sign in again at any time.
- GameVault+ is now available in the desktop app. The GameVault+ tab signs in with a Phalcode account, shows and rechecks the subscription, and logs out, just like the web UI. The licence is kept on the computer, so the tab keeps its state after an app restart and still shows the last known subscription while Phalcode cannot be reached. Previously the desktop app only opened the GameVault+ website.
- The desktop app can now show the game you are playing on your Discord profile. It is off by default, switched on or off on the Discord card of the GameVault+ tab, and only runs while GameVault+ is active. The presence clears when the playtime tracker confirms the game is gone (up to about two minutes, the same launcher grace the tracker uses for playtime) and immediately when the switch or the subscription goes away. The card also shows whether Discord is reachable and which game is currently shared.
- GameVault 2 now supports community themes. Browse and install themes from the community repository under **Settings → Appearance → Community themes**, import a `.gvtheme` file directly, and switch back to the built-in themes at any time. The template download comes from the repository and always matches the current format. Themes only change colours and are a GameVault+ feature; imported themes are kept across app updates on desktop and in browser storage in the Web UI.
- The desktop app now implements the GameVault client APIs: the documented CLI actions (`show`, `install`, `uninstall`, `start`, `help`, `version`), the `gamevault://` actions (including install/uninstall/start and the query action) and the `GameVault` named pipe with all documented queries. Links and CLI calls received before login are applied after signing in, installs hand over the requested version, and `--minimized`/`start` calls no longer bring the window to the front. Install and start auto-install requests open the Downloads tab and start the download there. Install and uninstall calls require an active GameVault+ subscription and open the GameVault+ checkout otherwise; `start` only auto-installs for subscribers and opens the game page otherwise. The "Download via GameVault Client" button on the web UI now actually starts the download in the desktop app.
- Fixed cold-start client API calls and `gamevault://` links that open a game (for example `GameVault.exe show --gameid=123` or a `gamevault://show?gameid=123` link) landing on the library instead of the requested game page; the login redirect no longer replaces the request.
- Fixed cold-start install and uninstall client API calls being treated as if there were no GameVault+ subscription while the app was still restoring the session. They now open the Downloads tab for installs and the requested game page for uninstalls (which still ask for confirmation) instead of opening the checkout.
- Installed games can now be added to the Steam library as non-Steam games, so they launch through GameVault and keep their custom launch options. This is a GameVault+ feature, off by default, switched on or off on the Steam card of the GameVault+ tab. It updates automatically as games are installed or removed, adds the game covers as Steam artwork, and removes the GameVault entries again when the switch is turned off, the subscription lapses, or a game is uninstalled. Restart Steam after enabling it to see the games. Existing non-GameVault shortcuts are never touched.
- Download cards now offer a "Create Desktop Shortcut" toggle after extraction finishes, just before installation. When enabled, a desktop shortcut is created automatically as soon as the game finishes installing.
- Download cards now show the estimated time remaining next to the download speed.
- [#95](https://github.com/Phalcode/gamevault-frontend/issues/95) Installed games from every server now stay visible and playable when connected to another server, labelled "From other Server" with the origin URL in the tooltip and Game Settings. Their installation and launch options remain available, while installed markers only apply to games actually installed on the current server, even when game IDs collide.
- Playtime from games installed from another server is now collected while connected elsewhere and sent to the game's own server the next time you connect to it.
- Fixed the Windows desktop app crashing right after launch on current Windows 11 builds.
- [#101](https://github.com/Phalcode/gamevault-frontend/issues/101) Fixed the desktop app staying in Offline Mode after the server becomes reachable again. The connection check now always asks the server instead of trusting a possibly broken cache entry, and the offline Library offers a retry button so you no longer have to wipe the app cache by hand.
- SSO login in the web UI now runs in the window you started from instead of a popup. The popup could complete the login on its own while the original window stayed on the login form, and the reload that followed could end with "Your session has expired" right after signing in.
- Fixed SSO login in the desktop app when the identity provider runs its own login popup, like Authentik's Plex source. The app now allows those popups instead of silently blocking them, so the login can finish.
- [#94](https://github.com/Phalcode/gamevault-frontend/issues/94) Fixed games not starting on macOS and Linux when they come from ZIP or 7z archives or from a single compressed file like an `.AppImage.gz`. Extraction and installation dropped the executable permission of their programs, so a macOS app failed with "The application can't be opened".
- [#93](https://github.com/Phalcode/gamevault-frontend/issues/93) Fixed the umu setup overlay staying on screen after an installer on Linux exited, and installer failures now show an Install Failed status with a "View launch log" button so you can see what went wrong and retry.
- Game names stay untranslated in game settings, bookmarks, alerts and notifications.
- Long game names in Game Settings now stay within the sidebar instead of overlapping its content.
- [#73](https://github.com/Phalcode/gamevault-frontend/issues/73) Copy the selected launch executable path from Game Settings and, as an editor or admin, apply the launch executable or the launch parameters to all users with one click.
- YouTube links opened from embedded videos now open in the system browser.
- Filter dialogs now show how many items match the current search.
- Downloads now trust the certificates that are installed in the operating system, so a server behind a reverse proxy with a certificate from an internal or private certificate authority works again instead of failing with "error sending request for url". Logging in already worked because only the download itself validated certificates on its own.
- A failed download now names the real cause, for example an unknown issuer or a hostname mismatch, instead of only the request URL.
- Settings → Developer Tools (unlocked by clicking the version number five times) now has an "Ignore Certificate Errors" switch for servers whose self-signed certificate cannot be installed in the system certificate store. It only affects the app's own downloads, image fetches and playtime sync; the window keeps validating certificates.

### Thanks

- @Techfreakssm
- @ChrisS85
- @utlilb
- @MoSattler
- @Phoenix-Grand
- @an7hrax.se
- @kengurugames
- @Cline-Negatrev

## 17.2.0

### Changes

- [#571](https://github.com/Phalcode/gamevault-app/issues/571) Fixed login failing with a wrong-password error when the password contains characters like `ä`, `ö`, `ü`, `ß` or an emoji. Signing up worked because it sends JSON, only the login encoded the credentials in the wrong character set.
- Fixed the desktop app freezing when the launch log window opened after a failed game launch. The window is now created off the main thread, can be closed with the Close button, Escape or Ctrl/Cmd+W, and no longer blocks quitting or other actions.
- Opening the library after visiting a game is fast again. Installed games are scanned once and shared between the library, the game page and the tray menu, the offline playtime check no longer walks every installed game's files, and a recently loaded game list is reused instead of being fetched and rebuilt on every visit.
- [#154](https://github.com/Phalcode/gamevault-app/issues/154) The desktop app can translate its interface locally under Settings → Appearance → Interface translation, using Mozilla's translation engine. A language model is downloaded once, then everything works offline and no text leaves the computer. Game titles, tags, descriptions and user names stay untranslated, and descriptions and notes get a small translate button.
- Interface translation now shows the first screen already translated and reuses cached translations, so switching pages or opening dialogs no longer flashes the English text before the translated one.
- [#61](https://github.com/Phalcode/gamevault-frontend/issues/61) Added default extraction passwords under Settings → Downloads. Saved passwords are tried in order when an archive is protected, so auto-extract can unpack encrypted downloads unattended, and a download card can remember a password that worked. A typed password is always tried first, and GameVault still asks when none of them open the archive.
- [#398](https://github.com/Phalcode/gamevault-app/issues/398) Usage analytics now report feature usage, errors and sampled session replays with masked text, so the client can be improved without guessing. The privacy toggle applies immediately and survives app updates.
- [#447](https://github.com/Phalcode/gamevault-app/issues/447) The installed games list now uses the library's search, filters and sorting, and it keeps working offline from the cached game data.
- [#57](https://github.com/Phalcode/gamevault-frontend/issues/57) Added a random game button to the library toolbar, like GameVault 1 had. It picks from the whole library and ignores the active filters.
- The desktop app now handles `gamevault://show?gameid=<id>` links on Windows, Linux and macOS: the link opens the game, the request is remembered until login, and unknown ids or malformed links fall back to the library or are ignored.
- `gamevault://start?gameid=<id>` links launch an installed game directly. Links for games that are not installed, have no launch executable configured, or are malformed are ignored.
- Game Settings → Launch Options now has a "Create Desktop Shortcut" button. It creates a shortcut that starts the game, using the selected executable's icon (or the game cover when the executable has no icon) on Windows, Linux and macOS.
- Uninstalling a game now also removes its desktop shortcut(s) once no installed version is left.
- [#348](https://github.com/Phalcode/gamevault-app/issues/348) GameVault stays in the system tray only when the computer starts it. Launching the app yourself always opens the window again, even with "start minimized" enabled.
- The library now opens sorted by "Recent": installed games by when they were last played or installed, the server list by newest additions. Other sorts can still be picked and are remembered.
- The web UI now declares itself as English and translatable, so browsers offer their own translation again instead of assuming the page already matches the system language.
- Passwords, server addresses, file paths, versions and other technical details are no longer touched by interface or browser translation.

### Thanks

- @editon96
- @KairuByte
- @utlilb
- @RJSkudra

## 17.1.0

### Changes

- GameVault 2 is now available on Windows, Linux and macOS.
- Download and install a specific version of a game instead of only the latest one.
- Linux: AppImage and .deb packages, native file manager integration, and the GStreamer plugins needed for sound effects and trailers.
- Windows games on Linux run through umu-launcher, with automatic setup, per-game Proton/Wine overrides, Wine prefixes and launch logs.
- Offline mode: play installed games and track playtime without a server connection, then sync once you reconnect.
- Streamer / OPSEC mode masks user names, emails, profile pictures and the server URL. Toggle it with Ctrl/Cmd+Shift+O.
- Native download progress in the Windows taskbar, macOS dock and Linux launcher.
- Downloads survive restarts and page refreshes: interrupted downloads resume automatically, paused or cancelled ones stay paused.
- Redesigned system tray menu with the current game, live playtime and your five most recent games. The Windows jump list offers the same shortcuts.
- Installed games: disk usage per download location, install timestamps, automatic launch executable detection, and cleanup of leftover files after uninstalling.
- Sign in with SSO directly in the desktop app.
- An "Update available" indicator, reliable switching between stable, early-access and unstable update channels, and platform-correct version matching.
- Dates and numbers follow the system locale.
- Administrators can delete other users' progress entries and view or delete individual game files.
- Added an "Open" button for download locations.
- Fixed various stability issues: playtime tracking across session refreshes and offline periods, umu-launcher setup, freezes during uninstall, scans or large folders, and downloads stalling.
- Fixed various UI issues: tab switching, the sidebar indicator, settings dialogs on small screens, and Escape handling.
- Game websites in Additional Metadata are now collapsed behind a "More" button when a game has more than three, keeping the panel compact.
- Fixed extracting UDF-only disc images ([#36](https://github.com/Phalcode/gamevault-frontend/issues/36)) and only the first URL appearing in Additional Metadata ([#43](https://github.com/Phalcode/gamevault-frontend/issues/43)).

## 17.0.0

### Changes

- Implemented Gamepad support for UI
- Support for multiple game versions and version selection in the library. (Legacy Client always downloads the latest version)
- New installed games section in the library for tauri builds
- Game time tracker
- Fixed a bug where only the first 1000 Tags would be loaded in the library, now all tags are loaded
- [#22](https://github.com/Phalcode/gamevault-frontend/issues/22) - Added support for markdown in game descriptions and notes.
- [#32](https://github.com/Phalcode/gamevault-frontend/issues/32) - Redesigned the game settings page a bit.
- [#19](https://github.com/Phalcode/gamevault-frontend/issues/19) - Added News Editor for admins to edit server news with markdown support.
- Added an Early Access update channel, published from the `early-access` branch, alongside the existing stable and unstable channels.
- The desktop update channel now defaults to the channel the build was created for; users can still switch between stable, early-access, and unstable.
- Early Access and Unstable channels are only offered in the Settings update-channel picker after unlocking Developer Tools (tap the version number 5×). Developer Tools can be toggled off again the same way.
- Polished Linux and macOS packaging: the Debian package and binary are now `gamevault`, with proper license, homepage and description, a dedicated `.desktop` entry, and a bundled Debian changelog.
- Release assets on the `unstable` and `early-access` releases are now cleaned up by a dedicated, manifest-aware CI job that also runs after aborted or partially-failed builds, and are named consistently.
- Improved startup and loading performance via route-level code splitting, vendor bundle splitting, memoized game cards, lazy/async media loading, and deferred session-replay analytics.
- Fixed the download button not working on Linux when no root path is set.
- Surface immediate game launch failures to users.
- Fixed playtime tracking on Linux.
- Removed the debug media ID hover tooltip.
- Redesigned toast notifications to match the design system.
- Fixed library cards shrinking when pressing buttons inside them.
- Prefill demo credentials when the demo server is selected.
- Default and lock the server URL when the web UI is served by the backend.
- The logo now switches its text variant with the theme.
- Surface and fix non-executable shell scripts in launch options, added a sudo fallback for Linux, and allow running games as root on Linux.
- Stabilized popup heights so they no longer resize with content.

## 16.2.1

### Changes

- [#5](https://github.com/Phalcode/gamevault-frontend/issues/5) - Dynamically show and hide Basic Auth and SSO options on Login and Register pages based on server configuration
- [#6](https://github.com/Phalcode/gamevault-frontend/issues/6) - Use proper href links on game cards and community progress list for better accessibility (middle-click/right-click to open in new tab)
- [#9](https://github.com/Phalcode/gamevault-frontend/issues/9) - Fix search with special characters (apostrophes) causing blank page due to excessive history API calls (added debounce and duplicate URL check)

## 16.2.0

### Changes

- Added GameSettings
- Extended library filters
- Bug fix: Youtube player error 153

## 16.1.0

### Changes

- Added GameView Layout
- Added Support for SSO
- Added Sorting + Filtering

## 16.0.0

### Changes

- Initial release
