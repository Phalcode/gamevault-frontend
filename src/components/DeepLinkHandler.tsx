import { useDeepLinks } from "@/hooks/useDeepLinks";
import { useInteropQueries } from "@/hooks/useInteropQueries";
import { ClientInstallHandler } from "@/components/downloads/ClientInstallHandler";

/**
 * Headless bridge between the desktop URL scheme (`gamevault://`), the
 * GameVault client APIs (CLI verbs, `--uridata`, named pipe) and the router.
 * Also hosts the client-install queue so a download request is not tied to a
 * particular page. Mounted once inside the router.
 */
export default function DeepLinkHandler() {
  useDeepLinks();
  useInteropQueries();
  return <ClientInstallHandler />;
}
