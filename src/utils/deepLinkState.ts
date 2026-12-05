/**
 * Extra state passed with a `gamevault://` navigation that the game page must
 * act on once (auto install from the web handoff/CLI, or opening the settings
 * to run an uninstall request). Cleared from history after it was consumed.
 */
export interface GameDeepLinkState {
  fromDeepLink?: boolean;
  autoInstall?: { versionId: number | null };
  openSettings?: boolean;
  autoUninstall?: boolean;
}
