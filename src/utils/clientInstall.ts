export interface ClientInstallRequest {
  gameId: number;
  versionId: number | null;
}

const queue: ClientInstallRequest[] = [];
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * Queues a download requested by the client API until the desktop handler can
 * turn it into a normal Downloads card. Requests are processed in order.
 */
export function enqueueClientInstall(request: ClientInstallRequest): void {
  if (
    !Number.isSafeInteger(request.gameId) ||
    request.gameId <= 0 ||
    (request.versionId !== null &&
      (!Number.isSafeInteger(request.versionId) || request.versionId <= 0))
  ) {
    return;
  }
  if (
    queue.some(
      (entry) =>
        entry.gameId === request.gameId &&
        entry.versionId === request.versionId,
    )
  ) {
    return;
  }
  queue.push(request);
  notify();
}

export function takeClientInstallRequest(): ClientInstallRequest | null {
  return queue.shift() ?? null;
}

export function subscribeClientInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test helper: empty the in-memory queue. */
export function clearClientInstallQueueForTests(): void {
  queue.length = 0;
}
