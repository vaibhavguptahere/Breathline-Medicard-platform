export const ALLOWED_SELF_REGISTER_ROLES = ['patient', 'doctor', 'emergency'];

export const ALLOWED_RECORD_CATEGORIES = [
  'general',
  'lab-results',
  'prescription',
  'imaging',
  'emergency',
  'consultation',
];

export const ALLOWED_ACCESS_LEVELS = ['read', 'write', 'full'];

export const ALLOWED_QR_EXPIRIES = {
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '12h': 12 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '48h': 48 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

export const DEFAULT_MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const DEFAULT_MAX_FILES_PER_UPLOAD = 5;

export const ALLOWED_MEDICAL_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/plain',
];

export const ALLOWED_MEDICAL_EXTENSIONS = [
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.txt',
];

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidObjectId(id) {
  return typeof id === 'string' && OBJECT_ID_REGEX.test(id.trim());
}

export function normalizeEmail(email) {
  if (typeof email !== 'string') return '';
  return email.trim().toLowerCase();
}

export function isValidEmail(email) {
  const normalized = normalizeEmail(email);
  return normalized.length <= 254 && EMAIL_REGEX.test(normalized);
}

export function validatePassword(password) {
  if (typeof password !== 'string') {
    return { valid: false, error: 'Password is required' };
  }
  if (password.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters long' };
  }
  if (password.length > 128) {
    return { valid: false, error: 'Password must be at most 128 characters long' };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return {
      valid: false,
      error: 'Password must contain at least one letter and one number',
    };
  }
  return { valid: true };
}

export function sanitizeString(value, { maxLength = 500, trim = true } = {}) {
  if (typeof value !== 'string') return '';
  // Remove null bytes and control chars except newline/tab
  const cleaned = value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  const result = trim ? cleaned.trim() : cleaned;
  return result.slice(0, maxLength);
}

export function sanitizeFileName(fileName) {
  if (typeof fileName !== 'string' || !fileName.trim()) {
    return 'document';
  }
  const base = fileName.replace(/\\/g, '/').split('/').pop() || 'document';
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'document';
}

export function validatePagination(searchParams, { defaultLimit = 20, maxLimit = 100 } = {}) {
  const rawPage = Number.parseInt(searchParams.get('page'), 10);
  const rawLimit = Number.parseInt(searchParams.get('limit'), 10);

  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit >= 1
    ? Math.min(rawLimit, maxLimit)
    : defaultLimit;

  return { page, limit, skip: (page - 1) * limit };
}

export function validateQrExpiry(expiresIn) {
  const value = expiresIn || '24h';
  if (typeof value !== 'string' || !Object.hasOwn(ALLOWED_QR_EXPIRIES, value)) {
    return {
      valid: false,
      error: `Invalid expiry duration. Allowed values: ${Object.keys(ALLOWED_QR_EXPIRIES).join(', ')}`,
    };
  }
  return { valid: true, value, ms: ALLOWED_QR_EXPIRIES[value] };
}

function getFileExtension(fileName) {
  const clean = sanitizeFileName(fileName).toLowerCase();
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx) : '';
}

function hasValidMagicBytes(buffer, mimeType) {
  if (!buffer || buffer.length < 4) {
    return mimeType === 'text/plain';
  }
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  switch (mimeType) {
    case 'application/pdf':
      // %PDF
      return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
    case 'image/png':
      // 89 50 4E 47
      return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    case 'image/jpeg':
      // FF D8 FF
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/webp':
      // RIFF....WEBP
      return (
        bytes.length >= 12 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
      );
    case 'text/plain':
      // Ensure no null bytes indicative of binary disguised as text
      for (let i = 0; i < Math.min(bytes.length, 512); i++) {
        if (bytes[i] === 0x00) return false;
      }
      return true;
    default:
      return false;
  }
}

export function validateUploadFile(file, buffer = null, options = {}) {
  const {
    maxBytes = DEFAULT_MAX_FILE_SIZE_BYTES,
    allowedMimeTypes = ALLOWED_MEDICAL_MIME_TYPES,
    allowedExtensions = ALLOWED_MEDICAL_EXTENSIONS,
  } = options;

  if (!file || typeof file.name !== 'string') {
    return { valid: false, error: 'Invalid file object' };
  }

  const size = buffer ? buffer.byteLength ?? buffer.length : file.size;
  if (!Number.isFinite(size) || size <= 0) {
    return { valid: false, error: `File "${sanitizeFileName(file.name)}" is empty` };
  }

  if (size > maxBytes) {
    const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    return {
      valid: false,
      error: `File "${sanitizeFileName(file.name)}" exceeds maximum allowed size of ${maxMb}MB`,
    };
  }

  const mimeType = typeof file.type === 'string' ? file.type.toLowerCase() : '';
  if (!allowedMimeTypes.includes(mimeType)) {
    return {
      valid: false,
      error: `File "${sanitizeFileName(file.name)}" has unsupported type. Allowed: PDF, JPG, PNG, WebP, TXT.`,
    };
  }

  const ext = getFileExtension(file.name);
  if (!allowedExtensions.includes(ext)) {
    return {
      valid: false,
      error: `File "${sanitizeFileName(file.name)}" has unsupported extension "${ext || 'none'}".`,
    };
  }

  if (buffer && !hasValidMagicBytes(buffer, mimeType)) {
    return {
      valid: false,
      error: `File "${sanitizeFileName(file.name)}" content does not match its declared type (${mimeType}).`,
    };
  }

  return { valid: true, sanitizedName: sanitizeFileName(file.name), size, mimeType, ext };
}

export function validateRecordPayload(body, { partial = false } = {}) {
  const errors = [];
  const data = {};

  if (!partial || body.title !== undefined) {
    const title = sanitizeString(body.title, { maxLength: 200 });
    if (!title) {
      errors.push('Title is required');
    } else {
      data.title = title;
    }
  }

  if (body.description !== undefined) {
    if (typeof body.description !== 'string') {
      errors.push('Description must be a string');
    } else {
      data.description = sanitizeString(body.description, { maxLength: 4000 });
    }
  }

  if (body.category !== undefined) {
    if (!ALLOWED_RECORD_CATEGORIES.includes(body.category)) {
      errors.push(`Invalid category. Allowed: ${ALLOWED_RECORD_CATEGORIES.join(', ')}`);
    } else {
      data.category = body.category;
    }
  } else if (!partial) {
    data.category = 'general';
  }

  if (body.recordDate !== undefined && body.recordDate !== null && body.recordDate !== '') {
    const parsedDate = new Date(body.recordDate);
    if (Number.isNaN(parsedDate.getTime())) {
      errors.push('Invalid record date');
    } else {
      data.recordDate = parsedDate;
    }
  }

  if (body.isEmergencyVisible !== undefined) {
    data.isEmergencyVisible = Boolean(body.isEmergencyVisible);
  }

  return {
    valid: errors.length === 0,
    errors,
    data,
  };
}
