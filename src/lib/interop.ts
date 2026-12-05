/**
 * Bridge to the native GameVault client APIs (CLI verbs, `gamevault://` URIs
 * and the named pipe). The native side turns every entry point into a
 * `gamevault://` URL, queues it and wakes the webview; queries are answered
 * back through `interop_query_response`.
 */

/** Wakes the webview after links were queued (the queue is authoritative). */
export const INTEROP_WAKE_EVENT = "interop-link-available";
/** A named-pipe query that expects an answer from the webview. */
export const INTEROP_QUERY_EVENT = "interop-query";

async function invokeCommand<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

/** One query received over the named pipe. */
export interface InteropQueryRequest {
  id: number;
  query: string;
  gameId: number | null;
}

/** Takes every queued link from the native queue (cleared atomically). */
export function takePendingInteropLinks(): Promise<string[]> {
  return invokeCommand<string[]>("take_pending_interop_links");
}

/** Sends the answer to a pending named-pipe query back to the native side. */
export function respondInteropQuery(id: number, value: string): Promise<void> {
  return invokeCommand<void>("interop_query_response", { id, value });
}
