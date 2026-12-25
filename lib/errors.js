import { logger, getRequestId } from './logger.js';

export class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = undefined) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace?.(this, this.constructor);
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Invalid input', details = undefined) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Authentication required', code = 'AUTHENTICATION_ERROR') {
    super(message, 401, code);
  }
}

export class AuthorizationError extends AppError {
  constructor(message = 'Access denied', code = 'AUTHORIZATION_ERROR') {
    super(message, 403, code);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found', code = 'NOT_FOUND') {
    super(message, 404, code);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict', code = 'CONFLICT') {
    super(message, 409, code);
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Too many requests', retryAfterSeconds = 60) {
    super(message, 429, 'RATE_LIMIT_EXCEEDED', { retryAfterSeconds });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class ExternalServiceError extends AppError {
  constructor(service, message = 'External service unavailable') {
    super(`${service}: ${message}`, 502, 'EXTERNAL_SERVICE_ERROR', { service });
  }
}

export class DatabaseError extends AppError {
  constructor(message = 'Database service unavailable') {
    super(message, 503, 'DATABASE_ERROR');
  }
}

export function normalizeError(error) {
  if (error instanceof AppError) {
    return error;
  }

  if (error?.name === 'CastError') {
    return new ValidationError(`Invalid identifier format for ${error.path || 'field'}`);
  }

  if (error?.name === 'ValidationError' && error?.errors) {
    const messages = Object.values(error.errors).map((e) => e.message);
    return new ValidationError(messages[0] || 'Validation failed', { fields: messages });
  }

  if (error?.code === 11000) {
    return new ConflictError('A record with that unique value already exists');
  }

  if (error?.name === 'TokenExpiredError') {
    return new AuthenticationError('Token has expired', 'TOKEN_EXPIRED');
  }

  if (error?.name === 'JsonWebTokenError' || error?.name === 'NotBeforeError') {
    return new AuthenticationError('Invalid token', 'TOKEN_INVALID');
  }

  if (
    error?.name === 'MongooseServerSelectionError' ||
    error?.name === 'MongoNetworkError' ||
    error?.name === 'MongoTimeoutError'
  ) {
    return new DatabaseError('Database temporarily unavailable. Please try again.');
  }

  if (error instanceof SyntaxError && /JSON/i.test(error.message)) {
    return new ValidationError('Invalid JSON request body');
  }

  return new AppError('Internal server error', 500, 'INTERNAL_ERROR');
}

export function handleApiError(error, context = {}) {
  const { request, route = 'unknown' } = context;
  const requestId = context.requestId || getRequestId(request);
  const normalized = normalizeError(error);

  const logMeta = {
    requestId,
    route,
    code: normalized.code,
    statusCode: normalized.statusCode,
    error: normalized.isOperational && normalized.statusCode < 500 ? normalized.message : error,
  };

  if (normalized.statusCode >= 500) {
    logger.error('API request failed', logMeta);
  } else {
    logger.warn('API request rejected', logMeta);
  }

  const body = {
    error: normalized.message,
    code: normalized.code,
    requestId,
  };

  if (normalized.details && process.env.NODE_ENV !== 'production') {
    body.details = normalized.details;
  }

  const headers = {
    'X-Request-Id': requestId,
    'Content-Type': 'application/json',
  };

  if (normalized instanceof RateLimitError) {
    headers['Retry-After'] = String(normalized.retryAfterSeconds);
  }

  return Response.json(body, { status: normalized.statusCode, headers });
}
