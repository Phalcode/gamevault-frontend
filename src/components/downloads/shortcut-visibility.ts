import type { ActiveDownload } from "@/context/DownloadContext";

type ShortcutDownloadState = Pick<
  ActiveDownload,
  "status" | "extractionStatus" | "installationStatus" | "sourceFilesDeleted"
>;

/**
 * The shortcut preference only makes sense once extraction finished and the
 * card is waiting for (or retrying) the installation step.
 */
export function canShowShortcutToggle(
  download: ShortcutDownloadState,
  isTauri: boolean,
): boolean {
  if (!isTauri || download.sourceFilesDeleted) return false;
  if (download.status !== "completed") return false;
  if (download.extractionStatus !== "completed") return false;
  if (download.installationStatus === "completed") return false;
  if (
    download.installationStatus === "copying" ||
    download.installationStatus === "launching" ||
    download.installationStatus === "running"
  ) {
    return false;
  }
  return true;
}
