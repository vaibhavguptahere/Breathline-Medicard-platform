import { describe, it, expect, vi, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { generateQRToken, hashToken, generateToken } from '@/lib/auth';

const mockQrCreate = vi.fn();
const mockQrFindOne = vi.fn();
const mockQrUpdateMany = vi.fn();
const mockUserFindById = vi.fn();
const mockRecordFind = vi.fn();
const mockRecordFindById = vi.fn();
const mockAccessLogSave = vi.fn();
const mockAuditCreate = vi.fn();
const mockConnectDB = vi.fn().mockResolvedValue({});

vi.mock('@/lib/mongodb', () => ({
  default: (...args) => mockConnectDB(...args),
  getDatabaseState: () => 'connected',
}));

vi.mock('@/models/EmergencyQRToken', () => ({
  default: {
    create: (...args) => mockQrCreate(...args),
    findOne: (...args) => mockQrFindOne(...args),
    updateMany: (...args) => mockQrUpdateMany(...args),
  },
}));

vi.mock('@/models/User', () => ({
  default: {
    findById: (...args) => mockUserFindById(...args),
  },
}));

vi.mock('@/models/MedicalRecord', () => ({
  default: {
    find: (...args) => mockRecordFind(...args),
    findById: (...args) => mockRecordFindById(...args),
    findOne: vi.fn(),
  },
}));

vi.mock('@/models/AccessLog', () => ({
  default: function (data) {
    Object.assign(this, data);
    this._id = '507f1f77bcf86cd799439099';
    this.save = async () => {
      mockAccessLogSave(this);
      return this;
    };
  },
}));

vi.mock('@/models/AuditLog', () => ({
  default: {
    create: (...args) => mockAuditCreate(...args),
  },
}));

import {
  issueEmergencyQRToken,
  revokeEmergencyQRTokens,
  validateEmergencyQRToken,
  accessEmergencyPatientData,
} from '@/lib/services/emergencyAccessService';
import { POST as emergencyAccessPost } from '@/app/api/auth/emergency/access/route';
import { GET as fileDownloadGet } from '@/app/api/files/download/[fileId]/route';
import { emergencyAccessLimiter } from '@/lib/rateLimit';

const PATIENT_ID = '507f1f77bcf86cd799439011';
const OTHER_PATIENT_ID = '507f1f77bcf86cd799439012';
const RECORD_ID = '507f1f77bcf86cd799439022';

describe('Emergency QR token lifecycle and restrictions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    emergencyAccessLimiter.reset();
    mockConnectDB.mockResolvedValue({});
    mockAuditCreate.mockResolvedValue({});
    mockQrCreate.mockResolvedValue({});
  });

  it('issues QR token with hashed persistence and rejects invalid expiry duration', async () => {
    const patient = { _id: PATIENT_ID, profile: { firstName: 'Jane', lastName: 'Doe' } };

    await expect(issueEmergencyQRToken(patient, '100y')).rejects.toThrow('Invalid expiry duration');

    const issued = await issueEmergencyQRToken(patient, '1h');
    expect(issued.qrToken).toBeTruthy();
    expect(issued.expiresIn).toBe('1h');
    expect(mockQrCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        patientId: PATIENT_ID,
        jti: issued.tokenId,
        tokenHash: hashToken(issued.qrToken),
      })
    );
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'QR_TOKEN_GENERATED' })
    );
  });

  it('revokes active QR tokens and logs audit event', async () => {
    mockQrUpdateMany.mockResolvedValueOnce({ modifiedCount: 2 });
    const result = await revokeEmergencyQRTokens({ _id: PATIENT_ID });
    expect(result.revokedCount).toBe(2);
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'QR_TOKEN_REVOKED' })
    );
  });

  it('rejects malformed, expired, non-emergency, and revoked QR tokens', async () => {
    await expect(validateEmergencyQRToken('not-a-jwt')).rejects.toThrow('Malformed');

    const expired = jwt.sign(
      { userId: PATIENT_ID, type: 'emergency', jti: 'jti-exp' },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '-1s' }
    );
    await expect(validateEmergencyQRToken(expired)).rejects.toThrow('expired');

    const authToken = generateToken({ userId: PATIENT_ID, role: 'patient' }, '1h');
    await expect(validateEmergencyQRToken(authToken)).rejects.toThrow('Invalid token type');

    const revokedToken = generateQRToken(PATIENT_ID, '1h', 'jti-revoked');
    mockQrFindOne.mockResolvedValueOnce({
      jti: 'jti-revoked',
      patientId: PATIENT_ID,
      tokenHash: hashToken(revokedToken),
      revokedAt: new Date(),
    });
    await expect(validateEmergencyQRToken(revokedToken)).rejects.toThrow('revoked');
  });

  it('grants restricted emergency data and never stores raw QR token in AccessLog', async () => {
    const token = generateQRToken(PATIENT_ID, '1h', 'jti-valid');
    const qrRecord = {
      jti: 'jti-valid',
      patientId: PATIENT_ID,
      tokenHash: hashToken(token),
      revokedAt: null,
      useCount: 0,
      save: vi.fn().mockResolvedValue(true),
    };
    mockQrFindOne.mockResolvedValueOnce(qrRecord);
    mockUserFindById.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue({
        _id: PATIENT_ID,
        role: 'patient',
        isActive: true,
        email: 'private@example.com',
        profile: {
          firstName: 'Jane',
          lastName: 'Doe',
          dateOfBirth: new Date('1990-05-01'),
          phone: '555-0111',
          address: '123 Secret Home St',
          emergencyContact: { name: 'John Doe', phone: '555-0122', relationship: 'Spouse' },
        },
      }),
    });
    mockRecordFind.mockReturnValueOnce({
      select: vi.fn().mockResolvedValue([
        {
          title: 'Penicillin Allergy',
          description: 'Severe anaphylaxis',
          category: 'emergency',
          metadata: { recordDate: new Date('2024-01-10') },
        },
      ]),
    });

    const result = await accessEmergencyPatientData({ rawToken: token });
    expect(result.patient.profile.firstName).toBe('Jane');
    expect(result.patient.profile.address).toBeUndefined();
    expect(result.patient.email).toBeUndefined();
    expect(result.patient.emergencyRecords).toHaveLength(1);
    expect(qrRecord.useCount).toBe(1);

    // Ensure raw token is NOT persisted in AccessLog
    const savedAccessLog = mockAccessLogSave.mock.calls[0][0];
    expect(savedAccessLog.emergencyTokenId).toBe('jti-valid');
    expect(savedAccessLog.emergencyToken).toBeUndefined();
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'EMERGENCY_ACCESS_GRANTED' })
    );
  });

  it('POST /api/auth/emergency/access blocks cross-patient file downloads using another patient QR token', async () => {
    const otherPatientQr = generateQRToken(OTHER_PATIENT_ID, '1h', 'jti-other');
    mockQrFindOne.mockResolvedValueOnce({
      jti: 'jti-other',
      patientId: OTHER_PATIENT_ID,
      tokenHash: hashToken(otherPatientQr),
      revokedAt: null,
      useCount: 0,
      save: vi.fn().mockResolvedValue(true),
    });
    mockRecordFindById.mockResolvedValueOnce({
      _id: RECORD_ID,
      patientId: PATIENT_ID,
      metadata: { isEmergencyVisible: true },
      files: [{ filename: 'file-1', originalName: 'secret.pdf', mimetype: 'application/pdf', size: 120 }],
    });

    const req = new Request(
      `http://localhost/api/files/download/file-1?recordId=${RECORD_ID}&emergency=${encodeURIComponent(otherPatientQr)}`
    );
    const res = await fileDownloadGet(req, { params: Promise.resolve({ fileId: 'file-1' }) });
    expect(res.status).toBe(403);
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'UNAUTHORIZED_ACCESS_ATTEMPT' })
    );
  });

  it('POST /api/auth/emergency/access returns 400 for missing token', async () => {
    const req = new Request('http://localhost/api/auth/emergency/access', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    const res = await emergencyAccessPost(req);
    expect(res.status).toBe(400);
  });
});
