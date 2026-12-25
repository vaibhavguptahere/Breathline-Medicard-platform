import { describe, it, expect, vi } from 'vitest';
import { encrypt, decrypt } from '@/lib/encryption';
import {
  isValidObjectId,
  isValidEmail,
  normalizeEmail,
  validatePassword,
  sanitizeString,
  sanitizeFileName,
  validatePagination,
  validateQrExpiry,
  validateUploadFile,
  validateRecordPayload,
} from '@/lib/validation';
import { withRetry, isTransientError } from '@/lib/retry';
import { createRateLimiter } from '@/lib/rateLimit';
import { redactSensitive } from '@/lib/logger';
import { normalizeError, handleApiError, NotFoundError } from '@/lib/errors';

describe('AES-256-GCM encryption', () => {
  it('encrypts and decrypts text round-trip with random IV', () => {
    const plaintext = 'Sensitive allergy: Penicillin';
    const first = encrypt(plaintext);
    const second = encrypt(plaintext);

    expect(first).not.toBe(second);
    expect(first.split(':').length).toBe(3);
    expect(decrypt(first)).toBe(plaintext);
    expect(decrypt(second)).toBe(plaintext);
  });

  it('rejects tampered ciphertext', () => {
    const encrypted = encrypt('Medical note');
    const [iv, tag, data] = encrypted.split(':');
    const tampered = `${iv}:${tag}:${data.slice(0, -2)}00`;
    expect(() => decrypt(tampered)).toThrow();
  });
});

describe('Input and file upload validation', () => {
  it('validates ObjectIds, emails, passwords, and sanitizes strings', () => {
    expect(isValidObjectId('507f1f77bcf86cd799439011')).toBe(true);
    expect(isValidObjectId('not-an-object-id')).toBe(false);
    expect(normalizeEmail(' Test@Example.COM ')).toBe('test@example.com');
    expect(isValidEmail('valid@example.com')).toBe(true);
    expect(isValidEmail('invalid')).toBe(false);
    expect(validatePassword('Strong123').valid).toBe(true);
    expect(validatePassword('onlyletters').valid).toBe(false);
    expect(sanitizeString('hello\x00world  ')).toBe('helloworld');
    expect(sanitizeFileName('../../evil/report (1).pdf')).toBe('report__1_.pdf');
  });

  it('bounds pagination and enforces QR expiry allowlist', () => {
    const params = new URLSearchParams({ page: '-2', limit: '9999' });
    expect(validatePagination(params, { maxLimit: 100 })).toEqual({
      page: 1,
      limit: 100,
      skip: 0,
    });
    expect(validateQrExpiry('24h').valid).toBe(true);
    expect(validateQrExpiry('100y').valid).toBe(false);
  });

  it('validates uploaded PDF, PNG, size limits, extensions, and magic bytes', () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
    expect(
      validateUploadFile({ name: 'lab.pdf', type: 'application/pdf', size: pdfBytes.length }, pdfBytes).valid
    ).toBe(true);

    // Disguised executable claiming to be PDF
    const fakePdf = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    const magicFail = validateUploadFile(
      { name: 'fake.pdf', type: 'application/pdf', size: fakePdf.length },
      fakePdf
    );
    expect(magicFail.valid).toBe(false);
    expect(magicFail.error).toContain('does not match');

    // Oversized file
    const huge = validateUploadFile(
      { name: 'big.pdf', type: 'application/pdf', size: 15 * 1024 * 1024 },
      null,
      { maxBytes: 10 * 1024 * 1024 }
    );
    expect(huge.valid).toBe(false);
    expect(huge.error).toContain('maximum allowed size');

    // Unsupported MIME type
    expect(
      validateUploadFile({ name: 'script.js', type: 'application/javascript', size: 50 }).valid
    ).toBe(false);

    // Empty file
    expect(
      validateUploadFile({ name: 'empty.txt', type: 'text/plain', size: 0 }).valid
    ).toBe(false);
  });

  it('validates medical record payloads for create and partial update', () => {
    expect(validateRecordPayload({ title: '', category: 'bad-cat' }).valid).toBe(false);
    const partial = validateRecordPayload({ description: 'Updated note' }, { partial: true });
    expect(partial.valid).toBe(true);
    expect(partial.data.title).toBeUndefined();
    expect(partial.data.description).toBe('Updated note');
  });
});

describe('Retry, rate limiter, redaction, and error handling', () => {
  it('retries transient errors with bounded backoff and stops on non-transient errors', async () => {
    let attempts = 0;
    const result = await withRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          const err = new Error('temp failure');
          err.code = 'ECONNRESET';
          throw err;
        }
        return 'ok';
      },
      { retries: 2, baseDelayMs: 5, jitter: false, sleepFn: async () => {} }
    );
    expect(result).toBe('ok');
    expect(attempts).toBe(3);

    let nonTransientAttempts = 0;
    await expect(
      withRetry(
        async () => {
          nonTransientAttempts += 1;
          throw new Error('bad input');
        },
        { retries: 3, sleepFn: async () => {} }
      )
    ).rejects.toThrow('bad input');
    expect(nonTransientAttempts).toBe(1);
    expect(isTransientError({ statusCode: 503 })).toBe(true);
    expect(isTransientError({ statusCode: 400 })).toBe(false);
  });

  it('enforces fixed-window rate limits accurately', () => {
    const limiter = createRateLimiter({ name: 'test', windowMs: 1000, max: 2 });
    const t0 = 10000;
    expect(limiter.check('ip1', t0).allowed).toBe(true);
    expect(limiter.check('ip1', t0 + 10).allowed).toBe(true);
    const blocked = limiter.check('ip1', t0 + 20);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(limiter.check('ip1', t0 + 1001).allowed).toBe(true);
  });

  it('redacts sensitive fields and JWT strings from logs', () => {
    const fakeJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiIxMjMifQ.signaturepart';
    const sanitized = redactSensitive({
      action: 'AUTH_LOGIN',
      password: 'SecretPassword1',
      qrToken: 'abc',
      note: fakeJwt,
      nested: { authorization: 'Bearer xyz', ok: true },
    });
    expect(sanitized.password).toBe('[REDACTED]');
    expect(sanitized.qrToken).toBe('[REDACTED]');
    expect(sanitized.note).toBe('[REDACTED]');
    expect(sanitized.nested.authorization).toBe('[REDACTED]');
    expect(sanitized.nested.ok).toBe(true);
  });

  it('normalizes Mongo errors and hides stack traces in API responses', async () => {
    expect(normalizeError({ name: 'CastError', path: '_id' }).statusCode).toBe(400);
    expect(normalizeError({ code: 11000 }).statusCode).toBe(409);
    expect(normalizeError({ name: 'MongoNetworkError' }).statusCode).toBe(503);

    const response = handleApiError(new NotFoundError('Record missing'), {
      route: 'GET /api/test',
    });
    expect(response.status).toBe(404);
    const json = await response.json();
    expect(json.error).toBe('Record missing');
    expect(json.stack).toBeUndefined();
    expect(response.headers.get('X-Request-Id')).toBeTruthy();
  });
});
