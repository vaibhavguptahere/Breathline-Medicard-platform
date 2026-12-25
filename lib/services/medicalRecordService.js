import MedicalRecord from '../../models/MedicalRecord.js';
import { uploadFileToCloudinary, getSignedFileUrl } from '../cloudinary.js';
import {
  isValidObjectId,
  validateUploadFile,
  DEFAULT_MAX_FILES_PER_UPLOAD,
} from '../validation.js';
import {
  ValidationError,
  AuthorizationError,
  NotFoundError,
} from '../errors.js';
import { recordAuditEvent, recordAccessLog } from './auditService.js';

export function getActiveDoctorPermission(record, doctorId) {
  if (!record?.accessPermissions || !doctorId) return null;
  const docIdStr = String(doctorId);

  const perm = record.accessPermissions.find((p) => {
    const pDoctorId = p.doctorId?._id || p.doctorId;
    return pDoctorId && String(pDoctorId) === docIdStr && p.granted === true;
  });

  if (!perm) return null;
  if (perm.expiresAt && new Date(perm.expiresAt) <= new Date()) {
    return { ...perm, expired: true };
  }
  return { ...perm, expired: false };
}

export function canUserAccessRecord(user, record, { requireWrite = false, requireDownload = false } = {}) {
  if (!user || !record) {
    return { allowed: false, reason: 'missing_context' };
  }

  if (user.role === 'patient') {
    const owns = String(record.patientId) === String(user._id);
    return owns
      ? { allowed: true, accessLevel: 'full' }
      : { allowed: false, reason: 'not_owner' };
  }

  if (user.role === 'doctor') {
    const perm = getActiveDoctorPermission(record, user._id);
    if (!perm) return { allowed: false, reason: 'no_permission' };
    if (perm.expired) return { allowed: false, reason: 'permission_expired' };

    const level = perm.accessLevel || 'read';
    if (requireWrite && level === 'read') {
      return { allowed: false, reason: 'write_not_permitted' };
    }
    if (requireDownload && level === 'read') {
      return { allowed: false, reason: 'download_not_permitted' };
    }
    return { allowed: true, accessLevel: level, permission: perm };
  }

  if (user.role === 'emergency') {
    return record.metadata?.isEmergencyVisible === true
      ? { allowed: true, accessLevel: 'read' }
      : { allowed: false, reason: 'not_emergency_visible' };
  }

  return { allowed: false, reason: 'role_not_permitted' };
}

export async function authorizeEmergencyFileAccess(decodedQr, record) {
  if (!decodedQr?.userId || !record) {
    return { allowed: false, reason: 'invalid_qr_context' };
  }

  // Strictly enforce that the QR token belongs to THIS patient AND the record is marked emergency-visible
  if (String(record.patientId) !== String(decodedQr.userId)) {
    return { allowed: false, reason: 'patient_mismatch' };
  }

  if (record.metadata?.isEmergencyVisible !== true) {
    return { allowed: false, reason: 'not_emergency_visible' };
  }

  return { allowed: true, accessLevel: 'read' };
}

export async function validateAndUploadFiles(files, folder) {
  if (!files || files.length === 0) {
    throw new ValidationError('No files uploaded');
  }

  if (files.length > DEFAULT_MAX_FILES_PER_UPLOAD) {
    throw new ValidationError(`Maximum ${DEFAULT_MAX_FILES_PER_UPLOAD} files allowed per upload`);
  }

  const prepared = [];
  for (const file of files) {
    const arrayBuffer = await file.arrayBuffer();
    const uint8Array = new Uint8Array(arrayBuffer);
    const validation = validateUploadFile(file, uint8Array);
    if (!validation.valid) {
      throw new ValidationError(validation.error);
    }
    prepared.push({ file, uint8Array, validation });
  }

  const uploaded = [];
  for (const { uint8Array, validation } of prepared) {
    const cloudinaryResult = await uploadFileToCloudinary(
      uint8Array,
      validation.sanitizedName,
      folder,
      { mimeType: validation.mimeType, accessType: 'authenticated' }
    );

    uploaded.push({
      filename: cloudinaryResult.publicId,
      originalName: validation.sanitizedName,
      mimetype: validation.mimeType,
      size: cloudinaryResult.size || validation.size,
      cloudinaryUrl: cloudinaryResult.url,
      cloudinaryPublicId: cloudinaryResult.publicId,
      format: cloudinaryResult.format,
      storageAccessType: cloudinaryResult.accessType || 'authenticated',
      encrypted: false,
      uploadedAt: cloudinaryResult.uploadedAt || new Date(),
    });
  }

  return uploaded;
}

export function resolveSecureDownloadUrl(file, recordId, { attachment = false } = {}) {
  const signedUrl = getSignedFileUrl(file, { expiresInSeconds: 300, attachment });
  if (signedUrl) return signedUrl;
  return `/api/files/stream/${encodeURIComponent(file.filename)}?recordId=${encodeURIComponent(String(recordId))}`;
}

export async function verifyDoctorCanWritePatient(doctorUser, patientId, recordId = null) {
  if (!isValidObjectId(String(patientId))) {
    throw new ValidationError('Invalid patient ID');
  }

  if (recordId) {
    if (!isValidObjectId(String(recordId))) {
      throw new ValidationError('Invalid record ID');
    }
    const record = await MedicalRecord.findOne({ _id: recordId, patientId });
    if (!record) {
      throw new NotFoundError('Record not found for this patient');
    }
    const access = canUserAccessRecord(doctorUser, record, { requireWrite: true });
    if (!access.allowed) {
      throw new AuthorizationError('You do not have write permission for this medical record');
    }
    return record;
  }

  // For creating a new record for a patient, doctor must have at least one active write/full permission
  const grantedRecords = await MedicalRecord.find({
    patientId,
    'accessPermissions.doctorId': doctorUser._id,
    'accessPermissions.granted': true,
  });

  const hasWriteGrant = grantedRecords.some(
    (rec) => canUserAccessRecord(doctorUser, rec, { requireWrite: true }).allowed
  );

  if (!hasWriteGrant) {
    throw new AuthorizationError('Doctor does not have write permission for this patient');
  }

  return null;
}

export async function logMedicalRecordAccess({
  user,
  record,
  action,
  accessType,
  reason,
  request,
  emergencyTokenId,
}) {
  await recordAccessLog({
    patientId: record.patientId,
    accessorId: user?._id || null,
    recordId: record._id,
    accessType,
    accessReason: reason,
    emergencyTokenId,
    request,
  });

  await recordAuditEvent({
    action,
    actorId: user?._id || null,
    actorRole: user?.role || 'anonymous',
    targetType: 'medical_record',
    targetId: record._id,
    description: reason,
    severity: accessType === 'download' ? 'medium' : 'low',
    status: 'success',
    request,
  });
}
