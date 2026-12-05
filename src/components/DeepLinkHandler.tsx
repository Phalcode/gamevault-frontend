import { useDeepLinks } from "@/hooks/useDeepLinks";
import { useInteropQueries } from "@/hooks/useInteropQueries";

/**
 * Headless bridge between the desktop URL scheme (`gamevault://`), the
 * GameVault client APIs (CLI verbs, `--uridata`, named pipe) and the router.
 * Renders nothing; mounted once inside the router.
 */
export default function DeepLinkHandler() {
  useDeepLinks();
  useInteropQueries();
  return null;
}
