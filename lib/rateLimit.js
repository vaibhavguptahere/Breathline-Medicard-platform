import { getClientMeta } from './logger.js';

/**
 * Lightweight in-memory fixed-window rate limiter.
 * Suitable for single-instance deployments and tests; for multi-instance production
 * deployments replace with a shared store such as Redis/Upstash.
 */
export function createRateLimiter({ name = 'default', windowMs = 60_000, max = 60 } = {}) {
  const buckets = new Map();
  let lastCleanup = Date.now();

  function cleanup(now) {
    if (now - lastCleanup < windowMs) return;
    lastCleanup = now;
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }

  return {
    name,
    windowMs,
    max,
    check(key, now = Date.now()) {
      cleanup(now);
      const bucketKey = String(key || 'anonymous');
      let bucket = buckets.get(bucketKey);

      if (!bucket || bucket.resetAt <= now) {
        bucket = { count: 0, resetAt: now + windowMs };
        buckets.set(bucketKey, bucket);
      }

      if (bucket.count >= max) {
        const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
        return {
          allowed: false,
          limit: max,
          remaining: 0,
          resetAt: new Date(bucket.resetAt).toISOString(),
          retryAfterSeconds,
        };
      }

      bucket.count += 1;
      return {
        allowed: true,
        limit: max,
        remaining: Math.max(0, max - bucket.count),
        resetAt: new Date(bucket.resetAt).toISOString(),
        retryAfterSeconds: 0,
      };
    },
    peek(key, now = Date.now()) {
      const bucket = buckets.get(String(key || 'anonymous'));
      if (!bucket || bucket.resetAt <= now) {
        return {
          used: 0,
          limit: max,
          remaining: max,
          resetAt: new Date(now + windowMs).toISOString(),
        };
      }
      return {
        used: bucket.count,
        limit: max,
        remaining: Math.max(0, max - bucket.count),
        resetAt: new Date(bucket.resetAt).toISOString(),
      };
    },
    reset() {
      buckets.clear();
    },
  };
}

// Shared limiters tuned per endpoint sensitivity
export const authLimiter = createRateLimiter({
  name: 'auth',
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
});

export const emergencyAccessLimiter = createRateLimiter({
  name: 'emergency-access',
  windowMs: 60 * 1000, // 1 minute
  max: 15,
});

export const qrGenerationLimiter = createRateLimiter({
  name: 'qr-generation',
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20,
});

export const aiDailyLimiter = createRateLimiter({
  name: 'ai-daily',
  windowMs: 24 * 60 * 60 * 1000, // 24 hours
  max: 50,
});

export const verificationLimiter = createRateLimiter({
  name: 'verification',
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 30,
});

export function enforceRateLimit(request, limiter, keySuffix = '') {
  // Do not throttle unrelated unit tests unless explicitly tested via limiter.check()
  const { ipAddress, requestId } = getClientMeta(request);
  const key = keySuffix ? `${ipAddress}:${keySuffix}` : ipAddress;
  const result = limiter.check(key);

  if (!result.allowed) {
    return Response.json(
      {
        error: 'Too many requests. Please try again later.',
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: result.retryAfterSeconds,
        requestId,
      },
      {
        status: 429,
        headers: {
          'Retry-After': String(result.retryAfterSeconds),
          'X-RateLimit-Limit': String(result.limit),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': result.resetAt,
          'X-Request-Id': requestId,
        },
      }
    );
  }

  return null;
}
