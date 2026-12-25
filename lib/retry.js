const TRANSIENT_ERROR_NAMES = new Set([
  'MongoNetworkError',
  'MongoTimeoutError',
  'MongooseServerSelectionError',
  'AbortError',
  'TimeoutError',
]);

const TRANSIENT_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
]);

export function isTransientError(error) {
  if (!error) return false;
  if (TRANSIENT_ERROR_NAMES.has(error.name)) return true;
  if (TRANSIENT_ERROR_CODES.has(error.code)) return true;

  const status = error.http_code || error.statusCode || error.status;
  if (status === 429 || status === 502 || status === 503 || status === 504) {
    return true;
  }

  return false;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes an idempotent async operation with bounded exponential backoff.
 * Do NOT wrap non-idempotent mutations (e.g., creating records, charging, sending emails)
 * unless guarded by an idempotency key.
 */
export async function withRetry(fn, options = {}) {
  const {
    retries = 2,
    baseDelayMs = 150,
    maxDelayMs = 2000,
    jitter = true,
    shouldRetry = isTransientError,
    onRetry = null,
    sleepFn = sleep,
  } = options;

  let lastError;
  const maxAttempts = Math.max(1, retries + 1);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;

      const canRetry = attempt < maxAttempts && shouldRetry(error, attempt);
      if (!canRetry) {
        throw error;
      }

      const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const delay = jitter
        ? Math.floor(expDelay * (0.5 + Math.random() * 0.5))
        : expDelay;

      if (typeof onRetry === 'function') {
        onRetry(error, attempt, delay);
      }

      await sleepFn(delay);
    }
  }

  throw lastError;
}
