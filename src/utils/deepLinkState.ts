/**
 * Extra state passed with a `gamevault://` navigation that the game page must
 * act on once (opening settings to run an uninstall request). Client installs
 * are routed through the Downloads queue instead of this state.
 */
export interface GameDeepLinkState {
  fromDeepLink?: boolean;
  openSettings?: boolean;
  autoUninstall?: boolean;
}
