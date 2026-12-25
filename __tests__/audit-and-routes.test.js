import { describe, it, expect, vi, beforeEach } from 'vitest';
import { generateToken } from '@/lib/auth';

const mockAuditCreate = vi.fn();
const mockAccessLogSave = vi.fn();
const mockUserFindById = vi.fn();
const mockRecordFind = vi.fn();
const mockRecordFindOne = vi.fn();
const mockConnectDB = vi.fn().mockResolvedValue({});

vi.mock('@/lib/mongodb', () => ({
  default: (...args) => mockConnectDB(...args),
  getDatabaseState: () => 'connected',
}));

vi.mock('@/models/AuditLog', () => ({
  default: {
    create: (...args) => mockAuditCreate(...args),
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

vi.mock('@/models/User', () => ({
  default: {
    findById: (...args) => mockUserFindById(...args),
  },
}));

vi.mock('@/models/MedicalRecord', () => ({
  default: {
    find: (...args) => mockRecordFind(...args),
    findOne: (...args) => mockRecordFindOne(...args),
  },
}));

import { recordAuditEvent } from '@/lib/services/auditService';
import { GET as healthGet } from '@/app/api/health/route';
import { POST as setupAdminPost } from '@/app/api/admin/setup-admin/route';
import { POST as createHospitalPost } from '@/app/api/hospitals/route';
import { POST as doctorUploadPost } from '@/app/api/auth/doctor/patient-records/[patientId]/upload/route';

const PATIENT_ID = '507f1f77bcf86cd799439011';
const DOCTOR_ID = '507f1f77bcf86cd799439013';

describe('Audit logging service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redacts sensitive details and stores structured metadata', async () => {
    mockAuditCreate.mockResolvedValueOnce({ _id: 'audit-1' });
    await recordAuditEvent({
      action: 'AUTH_LOGIN_SUCCESS',
      actorId: PATIENT_ID,
      actorRole: 'patient',
      description: 'Login ok',
      details: { password: 'secret', token: 'jwt-val', safe: true },
      request: new Request('http://localhost/api/auth/login', {
        headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1', 'user-agent': 'vitest' },
      }),
    });

    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUTH_LOGIN_SUCCESS',
        ipAddress: '203.0.113.10',
        details: {
          password: '[REDACTED]',
          token: '[REDACTED]',
          safe: true,
        },
      })
    );
  });

  it('swallows audit persistence errors so primary flows do not crash', async () => {
    mockAuditCreate.mockRejectedValueOnce(new Error('DB write failure'));
    const entry = await recordAuditEvent({
      action: 'PATIENT_DATA_ACCESSED',
      actorRole: 'doctor',
    });
    expect(entry).toBeNull();
  });
});

describe('Security regression tests for routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnectDB.mockResolvedValue({});
    delete process.env.ADMIN_SETUP_TOKEN;
  });

  it('GET /api/health returns 200 when database is connected and 503 when unreachable', async () => {
    const okRes = await healthGet(new Request('http://localhost/api/health'));
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json();
    expect(okJson.status).toBe('ok');
    expect(okJson.checks.database).toBe('connected');

    mockConnectDB.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const failRes = await healthGet(new Request('http://localhost/api/health'));
    expect(failRes.status).toBe(503);
    const failJson = await failRes.json();
    expect(failJson.status).toBe('degraded');
    expect(failJson.checks.database).toBe('unreachable');
  });

  it('POST /api/admin/setup-admin is disabled without ADMIN_SETUP_TOKEN and rejects bad tokens', async () => {
    const disabledRes = await setupAdminPost(new Request('http://localhost/api/admin/setup-admin', { method: 'POST' }));
    expect(disabledRes.status).toBe(403);

    process.env.ADMIN_SETUP_TOKEN = 'super-long-random-setup-token';
    const wrongRes = await setupAdminPost(
      new Request('http://localhost/api/admin/setup-admin', {
        method: 'POST',
        headers: { 'x-setup-token': 'wrong-token' },
      })
    );
    expect(wrongRes.status).toBe(403);
  });

  it('POST /api/hospitals rejects non-admin authenticated users', async () => {
    mockUserFindById.mockResolvedValueOnce({ _id: PATIENT_ID, role: 'patient', isActive: true });
    const token = generateToken({ userId: PATIENT_ID, role: 'patient' }, '1h');
    const res = await createHospitalPost(
      new Request('http://localhost/api/hospitals', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Rogue Hospital' }),
      })
    );
    expect(res.status).toBe(403);
  });

  it('POST /api/auth/doctor/patient-records/[patientId]/upload blocks unauthorized doctors', async () => {
    mockUserFindById.mockResolvedValueOnce({ _id: DOCTOR_ID, role: 'doctor', isActive: true });
    mockRecordFind.mockResolvedValueOnce([]);
    const token = generateToken({ userId: DOCTOR_ID, role: 'doctor' }, '1h');

    const formData = new FormData();
    formData.append('title', 'Injected Record');
    formData.append('files', new File(['hello'], 'note.txt', { type: 'text/plain' }));

    const res = await doctorUploadPost(
      new Request(`http://localhost/api/auth/doctor/patient-records/${PATIENT_ID}/upload`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: formData,
      }),
      { params: Promise.resolve({ patientId: PATIENT_ID }) }
    );
    expect(res.status).toBe(403);
  });
});
