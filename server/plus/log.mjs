/**
 * Tiny leveled logger.
 *
 * Invariant: tokens, authorization codes, cookies, display names and upstream
 * error descriptions never reach the log. Callers log fixed event names and
 * safe codes only.
 */

const LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };

export function createLogger(level = "info") {
  const threshold = LEVELS[level] ?? LEVELS.info;

  function write(name, args) {
    if ((LEVELS[name] ?? LEVELS.info) > threshold) return;
    const prefix = `[gamevault-plus] ${name}:`;
    if (name === "error") console.error(prefix, ...args);
    else if (name === "warn") console.warn(prefix, ...args);
    else console.log(prefix, ...args);
  }

  return {
    error: (...args) => write("error", args),
    warn: (...args) => write("warn", args),
    info: (...args) => write("info", args),
    debug: (...args) => write("debug", args),
  };
}

export const silentLogger = {
  error() {},
  warn() {},
  info() {},
  debug() {},
};
