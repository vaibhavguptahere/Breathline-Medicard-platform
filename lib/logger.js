import crypto from 'crypto';

const SENSITIVE_KEY_PATTERN =
  /password|token|secret|authorization|cookie|apikey|api_key|api_secret|cloudinaryurl|encrypteddata|credential|privatekey|private_key/i;

const REDACTED = '[REDACTED]';

export function redactSensitive(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 5) return '[MAX_DEPTH]';

  if (typeof value === 'string') {
    // Redact JWT-like strings if accidentally placed in a free-text field
    if (/^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+$/.test(value)) {
      return REDACTED;
    }
    return value;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      code: value.code,
      ...(process.env.NODE_ENV !== 'production' ? { stack: value.stack } : {}),
    };
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, depth + 1));
  }

  if (typeof value === 'object') {
    const output = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        output[key] = REDACTED;
      } else {
        output[key] = redactSensitive(val, depth + 1);
      }
    }
    return output;
  }

  return value;
}

export function getRequestId(request) {
  const existing = request?.headers?.get?.('x-request-id');
  if (existing && /^[a-zA-Z0-9._-]{8,64}$/.test(existing)) {
    return existing;
  }
  return crypto.randomUUID();
}

export function getClientMeta(request) {
  const forwarded = request?.headers?.get?.('x-forwarded-for');
  const realIp = request?.headers?.get?.('x-real-ip');
  const ipAddress = forwarded
    ? forwarded.split(',')[0].trim()
    : realIp || 'unknown';
  const userAgent = (request?.headers?.get?.('user-agent') || 'unknown').slice(0, 300);
  const requestId = getRequestId(request);

  return { ipAddress, userAgent, requestId };
}

function writeLog(level, message, meta = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'breathline-api',
    message,
    ...redactSensitive(meta),
  };

  if (process.env.NODE_ENV === 'test' && process.env.DEBUG_TEST_LOGS !== 'true') {
    return entry;
  }

  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
  return entry;
}

export const logger = {
  debug(message, meta) {
    if (process.env.NODE_ENV === 'production') return null;
    return writeLog('debug', message, meta);
  },
  info(message, meta) {
    return writeLog('info', message, meta);
  },
  warn(message, meta) {
    return writeLog('warn', message, meta);
  },
  error(message, meta) {
    return writeLog('error', message, meta);
  },
};

export default logger;
