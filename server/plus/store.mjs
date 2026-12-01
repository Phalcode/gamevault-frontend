/**
 * In-memory session and transaction store.
 *
 * The browser only ever receives opaque identifiers. Tokens, display names and
 * subscription snapshots stay in this process. A restart therefore ends every
 * GameVault+ session (the UI degrades to signed-out); that is intentional for
 * the first version and documented. Multi-instance deployments need sticky
 * sessions or a shared store.
 */

export function createMemoryStore({
  now = Date.now,
  sessionTtlMs = 30 * 24 * 60 * 60 * 1000,
  txTtlMs = 10 * 60 * 1000,
  maxSessions = 10_000,
  maxTransactions = 10_000,
  randomId,
} = {}) {
  if (typeof randomId !== "function") {
    throw new Error("createMemoryStore requires a randomId function");
  }

  /** @type {Map<string, any>} */
  const sessions = new Map();
  /** @type {Map<string, any>} */
  const transactions = new Map();

  function isExpired(entry, ttl) {
    return !entry || now() - entry.createdAt > ttl;
  }

  return {
    createSession(data) {
      const id = randomId();
      const createdAt = now();
      if (sessions.size >= maxSessions) {
        const oldest = sessions.keys().next();
        if (!oldest.done) sessions.delete(oldest.value);
      }
      const session = {
        id,
        createdAt,
        lastSeenAt: createdAt,
        lastManualCheckAt: 0,
        displayName: data.displayName,
        provider: data.provider,
        refreshToken: data.refreshToken,
        accessToken: data.accessToken ?? null,
        accessExpiresAt: data.accessExpiresAt ?? 0,
        snapshot: data.snapshot ?? null,
      };
      sessions.set(id, session);
      return session;
    },

    getSession(id) {
      if (!id) return null;
      const session = sessions.get(id);
      if (!session) return null;
      if (isExpired(session, sessionTtlMs)) {
        sessions.delete(id);
        return null;
      }
      session.lastSeenAt = now();
      return session;
    },

    updateSession(id, patch) {
      const session = sessions.get(id);
      if (!session) return null;
      Object.assign(session, patch);
      return session;
    },

    deleteSession(id) {
      if (!id) return;
      sessions.delete(id);
    },

    createTransaction(data) {
      const id = randomId();
      if (transactions.size >= maxTransactions) {
        const oldest = transactions.keys().next();
        if (!oldest.done) transactions.delete(oldest.value);
      }
      transactions.set(id, { ...data, createdAt: now() });
      return id;
    },

    /** Single-use: a transaction is removed on the first lookup, valid or not. */
    takeTransaction(id) {
      if (!id) return null;
      const tx = transactions.get(id);
      transactions.delete(id);
      if (!tx) return null;
      if (isExpired(tx, txTtlMs)) return null;
      return tx;
    },

    sweep() {
      const current = now();
      for (const [id, session] of sessions) {
        if (current - session.createdAt > sessionTtlMs) sessions.delete(id);
      }
      for (const [id, tx] of transactions) {
        if (current - tx.createdAt > txTtlMs) transactions.delete(id);
      }
    },

    get sessionCount() {
      return sessions.size;
    },
  };
}
