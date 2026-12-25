import { describe, it, expect, vi, beforeEach } from 'vitest';
import { generateToken } from '@/lib/auth';

const mockRecordFind = vi.fn();
const mockRecordFindOne = vi.fn();
const mockRecordFindById = vi.fn();
const mockRecordFindOneAndUpdate = vi.fn();
const mockRecordFindOneAndDelete = vi.fn();
const mockRecordCountDocuments = vi.fn();
const mockRecordSave = vi.fn();
const mockUserFindById = vi.fn();
const mockAccessLogSave = vi.fn();
const mockAuditCreate = vi.fn();
const mockUploadToCloudinary = vi.fn();
const mockGetSignedFileUrl = vi.fn();
const mockConnectDB = vi.fn().mockResolvedValue({});

vi.mock('@/lib/mongodb', () => ({
  default: (...args) => mockConnectDB(...args),
  getDatabaseState: () => 'connected',
}));

vi.mock('@/lib/cloudinary', () => ({
  uploadFileToCloudinary: (...args) => mockUploadToCloudinary(...args),
  getSignedFileUrl: (...args) => mockGetSignedFileUrl(...args),
  deleteFileFromCloudinary: vi.fn(),
  getFileFromCloudinary: vi.fn(),
}));

vi.mock('@/models/MedicalRecord', () => {
  const MockMedicalRecord = function (data) {
    Object.assign(this, data);
    this._id = data._id || '507f1f77bcf86cd799439022';
    this.files = data.files || [];
    this.metadata = data.metadata || {};
    this.accessPermissions = data.accessPermissions || [];
    this.save = async () => {
      mockRecordSave(this);
      return this;
    };
  };
  MockMedicalRecord.find = (...args) => mockRecordFind(...args);
  MockMedicalRecord.findOne = (...args) => mockRecordFindOne(...args);
  MockMedicalRecord.findById = (...args) => mockRecordFindById(...args);
  MockMedicalRecord.findOneAndUpdate = (...args) => mockRecordFindOneAndUpdate(...args);
  MockMedicalRecord.findOneAndDelete = (...args) => mockRecordFindOneAndDelete(...args);
  MockMedicalRecord.countDocuments = (...args) => mockRecordCountDocuments(...args);
  return { default: MockMedicalRecord };
});

vi.mock('@/models/User', () => ({
  default: {
    findById: (...args) => mockUserFindById(...args),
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
  canUserAccessRecord,
  authorizeEmergencyFileAccess,
  validateAndUploadFiles,
  verifyDoctorCanWritePatient,
} from '@/lib/services/medicalRecordService';
import { ExternalServiceError } from '@/lib/errors';
import { GET as getRecords, POST as createRecord } from '@/app/api/auth/patient/records/route';
import {
  GET as getRecordById,
  PUT as updateRecordById,
  DELETE as deleteRecordById,
} from '@/app/api/auth/patient/records/[recordId]/route';

const PATIENT_ID = '507f1f77bcf86cd799439011';
const OTHER_PATIENT_ID = '507f1f77bcf86cd799439012';
const DOCTOR_ID = '507f1f77bcf86cd799439013';
const RECORD_ID = '507f1f77bcf86cd799439022';

function makeAuthHeaders(userId, role) {
  const token = generateToken({ userId, role }, '1h');
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

describe('Medical record ownership and RBAC authorization', () => {
  it('allows patient to access only their own records', () => {
    const record = { patientId: PATIENT_ID, metadata: { isEmergencyVisible: false }, accessPermissions: [] };
    expect(canUserAccessRecord({ _id: PATIENT_ID, role: 'patient' }, record).allowed).toBe(true);
    expect(canUserAccessRecord({ _id: OTHER_PATIENT_ID, role: 'patient' }, record).allowed).toBe(false);
  });

  it('enforces doctor grant, expiration, and read-only vs write/download permissions', () => {
    const future = new Date(Date.now() + 86400_000);
    const past = new Date(Date.now() - 86400_000);

    const readOnlyRecord = {
      patientId: PATIENT_ID,
      accessPermissions: [{ doctorId: DOCTOR_ID, granted: true, accessLevel: 'read', expiresAt: future }],
    };
    expect(canUserAccessRecord({ _id: DOCTOR_ID, role: 'doctor' }, readOnlyRecord).allowed).toBe(true);
    expect(
      canUserAccessRecord({ _id: DOCTOR_ID, role: 'doctor' }, readOnlyRecord, { requireDownload: true }).reason
    ).toBe('download_not_permitted');
    expect(
      canUserAccessRecord({ _id: DOCTOR_ID, role: 'doctor' }, readOnlyRecord, { requireWrite: true }).reason
    ).toBe('write_not_permitted');

    const expiredRecord = {
      patientId: PATIENT_ID,
      accessPermissions: [{ doctorId: DOCTOR_ID, granted: true, accessLevel: 'write', expiresAt: past }],
    };
    expect(canUserAccessRecord({ _id: DOCTOR_ID, role: 'doctor' }, expiredRecord).reason).toBe('permission_expired');

    const writeRecord = {
      patientId: PATIENT_ID,
      accessPermissions: [{ doctorId: DOCTOR_ID, granted: true, accessLevel: 'write', expiresAt: future }],
    };
    expect(
      canUserAccessRecord({ _id: DOCTOR_ID, role: 'doctor' }, writeRecord, { requireWrite: true }).allowed
    ).toBe(true);
  });

  it('restricts emergency responders and QR file access to matching patient & emergency-visible records', async () => {
    const privateRec = { patientId: PATIENT_ID, metadata: { isEmergencyVisible: false } };
    const emergencyRec = { patientId: PATIENT_ID, metadata: { isEmergencyVisible: true } };

    expect(canUserAccessRecord({ _id: 'e1', role: 'emergency' }, privateRec).allowed).toBe(false);
    expect(canUserAccessRecord({ _id: 'e1', role: 'emergency' }, emergencyRec).allowed).toBe(true);

    // Cross-patient QR token MUST be denied
    expect(
      (await authorizeEmergencyFileAccess({ userId: OTHER_PATIENT_ID }, emergencyRec)).reason
    ).toBe('patient_mismatch');

    // Same patient, non-emergency record MUST be denied
    expect(
      (await authorizeEmergencyFileAccess({ userId: PATIENT_ID }, privateRec)).reason
    ).toBe('not_emergency_visible');

    // Same patient, emergency-visible record is allowed
    expect(
      (await authorizeEmergencyFileAccess({ userId: PATIENT_ID }, emergencyRec)).allowed
    ).toBe(true);
  });

  it('blocks unauthorized doctors from writing to a patient record', async () => {
    mockRecordFind.mockResolvedValueOnce([]);
    await expect(
      verifyDoctorCanWritePatient({ _id: DOCTOR_ID, role: 'doctor' }, PATIENT_ID)
    ).rejects.toThrow('write permission');
  });
});

describe('File upload and Cloudinary failure handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects empty upload list and excessive file counts', async () => {
    await expect(validateAndUploadFiles([], 'folder')).rejects.toThrow('No files uploaded');
    const sixFiles = Array.from({ length: 6 }, () => ({}));
    await expect(validateAndUploadFiles(sixFiles, 'folder')).rejects.toThrow('Maximum 5 files');
  });

  it('propagates Cloudinary upload failures cleanly', async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
    const validFile = {
      name: 'lab-report.pdf',
      type: 'application/pdf',
      size: pdfBytes.length,
      arrayBuffer: async () => pdfBytes.buffer,
    };

    mockUploadToCloudinary.mockRejectedValueOnce(new ExternalServiceError('Cloudinary', 'Upload timeout'));

    await expect(validateAndUploadFiles([validFile], 'medical-records/p1')).rejects.toThrow(
      'Cloudinary: Upload timeout'
    );
  });

  it('returns authenticated Cloudinary metadata for valid upload', async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
    const validFile = {
      name: 'lab-report.pdf',
      type: 'application/pdf',
      size: pdfBytes.length,
      arrayBuffer: async () => pdfBytes.buffer,
    };

    mockUploadToCloudinary.mockResolvedValueOnce({
      publicId: 'medical-records/p1/lab-report_123',
      url: 'https://res.cloudinary.com/test/raw/authenticated/lab-report_123.pdf',
      format: 'pdf',
      size: pdfBytes.length,
      accessType: 'authenticated',
      uploadedAt: new Date(),
    });

    const result = await validateAndUploadFiles([validFile], 'medical-records/p1');
    expect(result).toHaveLength(1);
    expect(result[0].storageAccessType).toBe('authenticated');
    expect(result[0].cloudinaryPublicId).toBe('medical-records/p1/lab-report_123');
  });
});

describe('Patient medical records API routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnectDB.mockResolvedValue({});
    mockAuditCreate.mockResolvedValue({});
  });

  it('lists patient records with bounded pagination', async () => {
    mockUserFindById.mockResolvedValueOnce({ _id: PATIENT_ID, role: 'patient', isActive: true });
    const mockQuery = {
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      populate: vi.fn().mockResolvedValue([{ _id: RECORD_ID, title: 'Blood Test' }]),
    };
    mockRecordFind.mockReturnValueOnce(mockQuery);
    mockRecordCountDocuments.mockResolvedValueOnce(1);

    const req = new Request('http://localhost/api/auth/patient/records?page=1&limit=10', {
      headers: makeAuthHeaders(PATIENT_ID, 'patient'),
    });
    const res = await getRecords(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.records).toHaveLength(1);
    expect(data.pagination.total).toBe(1);
  });

  it('denies doctor role from accessing patient-only records endpoint', async () => {
    mockUserFindById.mockResolvedValueOnce({ _id: DOCTOR_ID, role: 'doctor', isActive: true });
    const req = new Request('http://localhost/api/auth/patient/records', {
      headers: makeAuthHeaders(DOCTOR_ID, 'doctor'),
    });
    const res = await getRecords(req);
    expect(res.status).toBe(403);
  });

  it('creates, validates, updates, and deletes medical records with audit logs', async () => {
    mockUserFindById.mockResolvedValue({ _id: PATIENT_ID, role: 'patient', isActive: true });

    const createReq = new Request('http://localhost/api/auth/patient/records', {
      method: 'POST',
      headers: makeAuthHeaders(PATIENT_ID, 'patient'),
      body: JSON.stringify({ title: 'Allergy Card', category: 'emergency', isEmergencyVisible: true }),
    });
    const createRes = await createRecord(createReq);
    expect(createRes.status).toBe(201);
    expect(mockRecordSave).toHaveBeenCalledOnce();
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'MEDICAL_RECORD_CREATED' })
    );

    // Invalid ObjectId returns 400
    const badIdRes = await getRecordById(
      new Request(`http://localhost/api/auth/patient/records/invalid`, {
        headers: makeAuthHeaders(PATIENT_ID, 'patient'),
      }),
      { params: Promise.resolve({ recordId: 'invalid' }) }
    );
    expect(badIdRes.status).toBe(400);

    // PUT updates only provided fields
    mockRecordFindOneAndUpdate.mockResolvedValueOnce({ _id: RECORD_ID, title: 'Updated Card' });
    const putRes = await updateRecordById(
      new Request(`http://localhost/api/auth/patient/records/${RECORD_ID}`, {
        method: 'PUT',
        headers: makeAuthHeaders(PATIENT_ID, 'patient'),
        body: JSON.stringify({ title: 'Updated Card' }),
      }),
      { params: Promise.resolve({ recordId: RECORD_ID }) }
    );
    expect(putRes.status).toBe(200);
    expect(mockRecordFindOneAndUpdate).toHaveBeenCalledWith(
      { _id: RECORD_ID, patientId: PATIENT_ID },
      { $set: expect.not.objectContaining({ description: undefined }) },
      expect.any(Object)
    );

    // DELETE missing record returns 404
    mockRecordFindOneAndDelete.mockResolvedValueOnce(null);
    const delRes = await deleteRecordById(
      new Request(`http://localhost/api/auth/patient/records/${RECORD_ID}`, {
        method: 'DELETE',
        headers: makeAuthHeaders(PATIENT_ID, 'patient'),
      }),
      { params: Promise.resolve({ recordId: RECORD_ID }) }
    );
    expect(delRes.status).toBe(404);
  });

  it('handles database failure gracefully with 503 response', async () => {
    mockUserFindById.mockResolvedValueOnce({ _id: PATIENT_ID, role: 'patient', isActive: true });
    const networkErr = new Error('connection lost');
    networkErr.name = 'MongoNetworkError';
    mockRecordFind.mockImplementationOnce(() => {
      throw networkErr;
    });

    const req = new Request('http://localhost/api/auth/patient/records', {
      headers: makeAuthHeaders(PATIENT_ID, 'patient'),
    });
    const res = await getRecords(req);
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.code).toBe('DATABASE_ERROR');
  });
});
