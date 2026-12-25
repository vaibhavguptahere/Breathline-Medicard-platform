import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

const JWT_ALGORITHM = 'HS256';
const DEV_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
let warnedAboutFallback = false;

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.trim().length > 0) {
    return secret;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable must be configured in production');
  }

  if (!warnedAboutFallback && process.env.NODE_ENV !== 'test') {
    warnedAboutFallback = true;
    console.warn('JWT_SECRET is not set. Using an ephemeral development secret; tokens will reset on restart.');
  }

  return DEV_FALLBACK_SECRET;
}

export async function hashPassword(password) {
  return await bcrypt.hash(password, 12);
}

export async function verifyPassword(password, hashedPassword) {
  if (typeof password !== 'string' || typeof hashedPassword !== 'string') {
    return false;
  }
  return await bcrypt.compare(password, hashedPassword);
}

export function generateToken(payload, expiresIn = '7d') {
  return jwt.sign(
    { ...payload, type: 'auth' },
    getJwtSecret(),
    { algorithm: JWT_ALGORITHM, expiresIn }
  );
}

export function verifyToken(token) {
  if (typeof token !== 'string' || !token.trim()) {
    return null;
  }
  try {
    return jwt.verify(token, getJwtSecret(), { algorithms: [JWT_ALGORITHM] });
  } catch {
    return null;
  }
}

export function verifyAuthToken(token) {
  const decoded = verifyToken(token);
  if (!decoded) {
    return { decoded: null, error: 'invalid_or_expired' };
  }
  // Explicitly prevent emergency QR tokens from authenticating as full user sessions
  if (decoded.type === 'emergency') {
    return { decoded: null, error: 'wrong_token_type' };
  }
  return { decoded, error: null };
}

export function generateQRToken(userId, expiresIn = '24h', jti = crypto.randomUUID()) {
  const token = jwt.sign(
    { userId: String(userId), type: 'emergency', jti },
    getJwtSecret(),
    { algorithm: JWT_ALGORITHM, expiresIn }
  );
  return token;
}

export function verifyQRTokenDetailed(token) {
  if (typeof token !== 'string' || !token.trim()) {
    return { decoded: null, reason: 'missing' };
  }

  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3) {
    return { decoded: null, reason: 'malformed' };
  }

  try {
    const decoded = jwt.verify(trimmed, getJwtSecret(), { algorithms: [JWT_ALGORITHM] });
    if (decoded.type !== 'emergency' || !decoded.userId) {
      return { decoded: null, reason: 'invalid_type' };
    }
    return { decoded, reason: null };
  } catch (error) {
    if (error?.name === 'TokenExpiredError') {
      return { decoded: null, reason: 'expired' };
    }
    return { decoded: null, reason: 'invalid' };
  }
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}
