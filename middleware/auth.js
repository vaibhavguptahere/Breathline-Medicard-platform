import { verifyAuthToken } from '../lib/auth.js';
import User from '../models/User.js';
import connectDB from '../lib/mongodb.js';
import { logger, getClientMeta } from '../lib/logger.js';

export function extractBearerToken(req) {
  const authHeader = req?.headers?.get?.('authorization');
  if (!authHeader || typeof authHeader !== 'string') return null;

  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return null;
  return parts[1] || null;
}

export async function authenticateToken(req) {
  const token = extractBearerToken(req);

  if (!token) {
    return { error: 'Access token required', status: 401, code: 'TOKEN_MISSING' };
  }

  const { decoded, error: tokenError } = verifyAuthToken(token);
  if (!decoded) {
    const meta = getClientMeta(req);
    logger.warn('Rejected bearer token', {
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      reason: tokenError,
    });
    return {
      error:
        tokenError === 'wrong_token_type'
          ? 'Emergency QR tokens cannot be used for account authentication'
          : 'Invalid or expired token',
      status: 401,
      code: tokenError === 'wrong_token_type' ? 'WRONG_TOKEN_TYPE' : 'TOKEN_INVALID',
    };
  }

  try {
    await connectDB();
    const user = await User.findById(decoded.userId);
    if (!user || !user.isActive) {
      return { error: 'User not found or inactive', status: 401, code: 'USER_INACTIVE' };
    }

    return { user, decoded };
  } catch (error) {
    logger.error('Authentication database failure', { error: error.message });
    return { error: 'Authentication service temporarily unavailable', status: 503, code: 'DATABASE_ERROR' };
  }
}

export function authorizeRoles(user, allowedRoles = []) {
  if (!user || !allowedRoles.includes(user.role)) {
    return { error: 'Access denied', status: 403, code: 'FORBIDDEN' };
  }
  return { authorized: true };
}

export async function requireAuth(req, allowedRoles = null) {
  const auth = await authenticateToken(req);
  if (auth.error) return auth;

  if (Array.isArray(allowedRoles) && allowedRoles.length > 0) {
    const roleCheck = authorizeRoles(auth.user, allowedRoles);
    if (roleCheck.error) {
      return {
        ...roleCheck,
        user: auth.user,
        decoded: auth.decoded,
      };
    }
  }

  return auth;
}
