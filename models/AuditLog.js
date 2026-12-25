import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema({
  action: {
    type: String,
    enum: [
      'AUTH_LOGIN_SUCCESS',
      'AUTH_LOGIN_FAILURE',
      'AUTH_REGISTER',
      'AUTH_PASSWORD_CHANGED',
      'DOCTOR_VERIFICATION_SUBMITTED',
      'DOCTOR_VERIFICATION_APPROVED',
      'DOCTOR_VERIFICATION_REJECTED',
      'DOCTOR_VERIFICATION_RESUBMISSION_REQUESTED',
      'DOCTOR_VERIFICATION_SUSPENDED',
      'DOCTOR_DOCUMENT_UPLOADED',
      'DOCTOR_VERIFICATION_STATUS_CHANGED',
      'DOCTOR_LICENSE_VERIFIED',
      'DOCTOR_LICENSE_REJECTED',
      'PATIENT_ACCESS_REQUEST_CREATED',
      'PATIENT_ACCESS_REQUEST_APPROVED',
      'PATIENT_ACCESS_REQUEST_REJECTED',
      'PATIENT_ACCESS_REQUEST_EXPIRED',
      'PATIENT_ACCESS_GRANTED',
      'PATIENT_DATA_ACCESSED',
      'PATIENT_DATA_EXPORTED',
      'PATIENT_REVOKED_ACCESS',
      'MEDICAL_RECORD_CREATED',
      'MEDICAL_RECORD_UPDATED',
      'MEDICAL_RECORD_DELETED',
      'MEDICAL_RECORD_FILE_UPLOADED',
      'MEDICAL_RECORD_FILE_DOWNLOADED',
      'QR_TOKEN_GENERATED',
      'QR_TOKEN_REVOKED',
      'EMERGENCY_ACCESS_GRANTED',
      'EMERGENCY_ACCESS_DENIED',
      'UNAUTHORIZED_ACCESS_ATTEMPT',
      'ADMIN_ACTION',
    ],
    required: true,
  },
  actorId: mongoose.Schema.Types.ObjectId,
  actorRole: {
    type: String,
    enum: ['patient', 'doctor', 'emergency', 'admin', 'anonymous', 'system'],
  },
  targetType: {
    type: String,
    enum: [
      'doctor',
      'patient',
      'user',
      'access_request',
      'verification',
      'doctor_verification',
      'medical_record',
      'file',
      'qr_token',
      'hospital',
      'admin',
    ],
  },
  targetId: mongoose.Schema.Types.ObjectId,
  description: String,
  details: mongoose.Schema.Types.Mixed,
  severity: {
    type: String,
    enum: ['low', 'medium', 'high', 'critical'],
    default: 'low',
  },
  ipAddress: String,
  userAgent: String,
  requestId: String,
  status: {
    type: String,
    enum: ['success', 'failure', 'warning'],
    default: 'success',
  },
  timestamp: { type: Date, default: Date.now },
  metadata: mongoose.Schema.Types.Mixed,
}, {
  timestamps: true,
});

auditLogSchema.index({ action: 1, timestamp: -1 });
auditLogSchema.index({ actorId: 1, timestamp: -1 });
auditLogSchema.index({ targetId: 1, timestamp: -1 });
auditLogSchema.index({ timestamp: -1 });

export default mongoose.models.AuditLog || mongoose.model('AuditLog', auditLogSchema);
