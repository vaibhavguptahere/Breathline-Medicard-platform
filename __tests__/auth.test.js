import { describe, it, expect, vi, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import {
  hashPassword,
  verifyPassword,
  generateToken,
  verifyToken,
  verifyAuthToken,
  generateQRToken,
  hashToken,
} from '@/lib/auth';

const mockUserFindOne = vi.fn();
const mockUserFindById = vi.fn();
const mockUserFindByIdAndUpdate = vi.fn();
const mockUserSave = vi.fn();
const mockAuditCreate = vi.fn();
const mockConnectDB = vi.fn().mockResolvedValue({});

vi.mock('@/lib/mongodb', () => ({
  default: (...args) => mockConnectDB(...args),
  getDatabaseState: () => 'connected',
}));

vi.mock('@/models/User', () => {
  const MockUser = function (data) {
    Object.assign(this, data);
    this._id = data._id || '507f1f77bcf86cd799439011';
    this.isActive = data.isActive ?? true;
    this.save = async () => {
      mockUserSave(this);
      return this;
    };
  };
  MockUser.findOne = (...args) => mockUserFindOne(...args);
  MockUser.findById = (...args) => mockUserFindById(...args);
  MockUser.findByIdAndUpdate = (...args) => mockUserFindByIdAndUpdate(...args);
  return { default: MockUser };
});

vi.mock('@/models/AuditLog', () => ({
  default: {
    create: (...args) => mockAuditCreate(...args),
  },
}));

import { authenticateToken, authorizeRoles, requireAuth } from '@/middleware/auth';
import { loginUser, registerUser, changeUserPassword } from '@/lib/services/authService';

function makeRequest(headers = {}) {
  return new Request('http://localhost/api/test', { headers });
}

describe('Authentication utilities', () => {
  it('hashes and verifies passwords with bcrypt', async () => {
    const hash = await hashPassword('SecurePass1');
    expect(hash).not.toBe('SecurePass1');
    expect(await verifyPassword('SecurePass1', hash)).toBe(true);
    expect(await verifyPassword('WrongPass1', hash)).toBe(false);
    expect(await verifyPassword(null, hash)).toBe(false);
  });

  it('generates and verifies HS256 auth tokens', () => {
    const token = generateToken({ userId: '507f1f77bcf86cd799439011', role: 'patient' }, '1h');
    const decoded = verifyToken(token);
    expect(decoded.userId).toBe('507f1f77bcf86cd799439011');
    expect(decoded.role).toBe('patient');
    expect(decoded.type).toBe('auth');
  });

  it('rejects expired tokens and tampered tokens', () => {
    const expired = jwt.sign(
      { userId: '507f1f77bcf86cd799439011', role: 'patient', type: 'auth' },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '-1s' }
    );
    expect(verifyToken(expired)).toBeNull();
    expect(verifyAuthToken(expired)).toEqual({ decoded: null, error: 'invalid_or_expired' });

    const wrongSecret = jwt.sign(
      { userId: '507f1f77bcf86cd799439011', role: 'patient' },
      'different-secret',
      { algorithm: 'HS256' }
    );
    expect(verifyToken(wrongSecret)).toBeNull();
  });

  it('rejects emergency QR tokens when used as account Bearer tokens', () => {
    const qrToken = generateQRToken('507f1f77bcf86cd799439011', '1h');
    expect(verifyAuthToken(qrToken)).toEqual({ decoded: null, error: 'wrong_token_type' });
  });

  it('produces deterministic SHA-256 token hashes without leaking raw token', () => {
    const raw = 'secret-qr-token';
    const digest = hashToken(raw);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).not.toContain(raw);
    expect(hashToken(raw)).toBe(digest);
  });
});

describe('Auth middleware and RBAC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnectDB.mockResolvedValue({});
  });

  it('returns 401 when bearer token is missing', async () => {
    const result = await authenticateToken(makeRequest());
    expect(result.status).toBe(401);
    expect(result.code).toBe('TOKEN_MISSING');
  });

  it('returns 401 when an emergency QR token is sent as Bearer auth', async () => {
    const qrToken = generateQRToken('507f1f77bcf86cd799439011', '1h');
    const result = await authenticateToken(
      makeRequest({ authorization: `Bearer ${qrToken}` })
    );
    expect(result.status).toBe(401);
    expect(result.code).toBe('WRONG_TOKEN_TYPE');
  });

  it('authenticates active user with valid token and enforces roles', async () => {
    const user = { _id: '507f1f77bcf86cd799439011', role: 'patient', isActive: true };
    mockUserFindById.mockResolvedValueOnce(user);
    const token = generateToken({ userId: user._id, role: user.role });

    const auth = await requireAuth(
      makeRequest({ authorization: `Bearer ${token}` }),
      ['patient']
    );
    expect(auth.error).toBeUndefined();
    expect(auth.user._id).toBe(user._id);

    const denied = authorizeRoles(user, ['admin']);
    expect(denied.status).toBe(403);
  });

  it('returns 401 for deactivated user', async () => {
    mockUserFindById.mockResolvedValueOnce({ _id: '507f1f77bcf86cd799439011', role: 'patient', isActive: false });
    const token = generateToken({ userId: '507f1f77bcf86cd799439011', role: 'patient' });
    const result = await authenticateToken(makeRequest({ authorization: `Bearer ${token}` }));
    expect(result.status).toBe(401);
  });

  it('returns 503 when database fails during auth lookup', async () => {
    mockConnectDB.mockRejectedValueOnce(new Error('DB down'));
    const token = generateToken({ userId: '507f1f77bcf86cd799439011', role: 'patient' });
    const result = await authenticateToken(makeRequest({ authorization: `Bearer ${token}` }));
    expect(result.status).toBe(503);
  });
});

describe('Auth service (login, register, changePassword)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuditCreate.mockResolvedValue({});
  });

  it('logs in successfully with valid credentials and emits audit log', async () => {
    const hashed = await hashPassword('Patient123');
    const user = {
      _id: '507f1f77bcf86cd799439011',
      email: 'alice@example.com',
      password: hashed,
      role: 'patient',
      profile: { firstName: 'Alice', lastName: 'Smith' },
      isActive: true,
      save: vi.fn().mockResolvedValue(true),
    };
    mockUserFindOne.mockResolvedValueOnce(user);

    const result = await loginUser({ email: '  ALICE@Example.com ', password: 'Patient123' }, makeRequest());
    expect(result.token).toBeTruthy();
    expect(result.user.email).toBe('alice@example.com');
    expect(result.user.password).toBeUndefined();
    expect(user.save).toHaveBeenCalledOnce();
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_LOGIN_SUCCESS', status: 'success' })
    );
  });

  it('rejects invalid login credentials and records failure audit event', async () => {
    const hashed = await hashPassword('Patient123');
    mockUserFindOne.mockResolvedValueOnce({
      _id: '507f1f77bcf86cd799439011',
      email: 'alice@example.com',
      password: hashed,
      role: 'patient',
      isActive: true,
    });

    await expect(
      loginUser({ email: 'alice@example.com', password: 'WrongPassword1' }, makeRequest())
    ).rejects.toThrow('Invalid email or password');

    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_LOGIN_FAILURE', status: 'failure' })
    );
  });

  it('rejects login for deactivated account', async () => {
    mockUserFindOne.mockResolvedValueOnce({
      _id: '507f1f77bcf86cd799439011',
      email: 'disabled@example.com',
      password: 'hash',
      role: 'patient',
      isActive: false,
    });
    await expect(
      loginUser({ email: 'disabled@example.com', password: 'Password1' }, makeRequest())
    ).rejects.toThrow('Account is deactivated');
  });

  it('blocks self-registration as admin', async () => {
    await expect(
      registerUser({
        email: 'hacker@example.com',
        password: 'Password123',
        role: 'admin',
        firstName: 'Bad',
        lastName: 'Actor',
      })
    ).rejects.toThrow('Invalid account role');
  });

  it('registers a valid patient with normalized email and weak-password rejection', async () => {
    await expect(
      registerUser({
        email: 'bob@example.com',
        password: 'short',
        role: 'patient',
        firstName: 'Bob',
        lastName: 'Ray',
      })
    ).rejects.toThrow('at least 8 characters');

    mockUserFindOne.mockResolvedValueOnce(null);
    const result = await registerUser({
      email: '  BOB@Example.com ',
      password: 'ValidPassword1',
      role: 'patient',
      firstName: 'Bob',
      lastName: 'Ray',
      phone: '555-0100',
    });
    expect(result.user.email).toBe('bob@example.com');
    expect(result.token).toBeTruthy();
    expect(mockUserSave).toHaveBeenCalledOnce();
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_REGISTER' })
    );
  });

  it('changes password only when current password matches and new password is strong', async () => {
    const hashed = await hashPassword('OldPass123');
    const user = { _id: '507f1f77bcf86cd799439011', role: 'doctor', password: hashed };
    await expect(
      changeUserPassword(user, { currentPassword: 'Wrong123', newPassword: 'NewPass123' })
    ).rejects.toThrow('Current password is incorrect');

    mockUserFindByIdAndUpdate.mockResolvedValueOnce({});
    await changeUserPassword(user, { currentPassword: 'OldPass123', newPassword: 'NewPass123' });
    expect(mockUserFindByIdAndUpdate).toHaveBeenCalledOnce();
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_PASSWORD_CHANGED', status: 'success' })
    );
  });
});
