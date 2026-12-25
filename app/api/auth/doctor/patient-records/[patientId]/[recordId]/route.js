import { requireAuth } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import connectDB from '@/lib/mongodb';
import { isValidObjectId } from '@/lib/validation';
import {
  getActiveDoctorPermission,
  logMedicalRecordAccess,
} from '@/lib/services/medicalRecordService';
import { recordAuditEvent } from '@/lib/services/auditService';
import { handleApiError, AuthorizationError, NotFoundError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function GET(request, { params }) {
  const requestId = getRequestId(request);
  try {
    const auth = await requireAuth(request, ['doctor']);
    if (auth.error) {
      return Response.json(
        { error: auth.error, code: auth.code, requestId },
        { status: auth.status, headers: { 'X-Request-Id': requestId } }
      );
    }

    const { user } = auth;
    const { patientId, recordId } = await params;

    if (!isValidObjectId(patientId) || !isValidObjectId(recordId)) {
      throw new ValidationError('Invalid patient or record ID');
    }

    await connectDB();

    const record = await MedicalRecord.findOne({
      _id: recordId,
      patientId,
      'accessPermissions.doctorId': user._id,
      'accessPermissions.granted': true,
    }).populate('metadata.doctorId', 'profile.firstName profile.lastName profile.specialization');

    if (!record) {
      await recordAuditEvent({
        action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
        actorId: user._id,
        actorRole: 'doctor',
        targetType: 'medical_record',
        targetId: recordId,
        description: 'Doctor attempted to view unauthorized or missing record',
        severity: 'high',
        status: 'failure',
        request,
      });
      throw new NotFoundError('Record not found or access denied');
    }

    const doctorPermission = getActiveDoctorPermission(record, user._id);
    if (!doctorPermission || doctorPermission.expired) {
      throw new AuthorizationError('Access has expired');
    }

    await logMedicalRecordAccess({
      user,
      record,
      action: 'PATIENT_DATA_ACCESSED',
      accessType: 'view',
      reason: `Doctor viewing record: ${record.title}`,
      request,
    });

    return Response.json({ record }, { headers: { 'X-Request-Id': requestId } });
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'GET /api/auth/doctor/patient-records/[patientId]/[recordId]',
    });
  }
}
