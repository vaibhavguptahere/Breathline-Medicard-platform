import { requireAuth } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import connectDB from '@/lib/mongodb';
import { isValidObjectId } from '@/lib/validation';
import {
  canUserAccessRecord,
  resolveSecureDownloadUrl,
  logMedicalRecordAccess,
} from '@/lib/services/medicalRecordService';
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
    const { searchParams } = new URL(request.url);
    const fileIndex = Number.parseInt(searchParams.get('fileIndex'), 10) || 0;

    if (!isValidObjectId(patientId) || !isValidObjectId(recordId)) {
      throw new ValidationError('Invalid patient or record ID');
    }

    await connectDB();

    const record = await MedicalRecord.findOne({
      _id: recordId,
      patientId,
      'accessPermissions.doctorId': user._id,
      'accessPermissions.granted': true,
    });

    if (!record) {
      throw new NotFoundError('Record not found or access denied');
    }

    const access = canUserAccessRecord(user, record, { requireDownload: true });
    if (!access.allowed) {
      const messages = {
        permission_expired: 'Access has expired',
        download_not_permitted: 'Download not permitted with read-only access',
      };
      throw new AuthorizationError(messages[access.reason] || 'Access denied');
    }

    if (!record.files || fileIndex < 0 || !record.files[fileIndex]) {
      throw new NotFoundError('File not found');
    }

    const file = record.files[fileIndex];

    await logMedicalRecordAccess({
      user,
      record,
      action: 'MEDICAL_RECORD_FILE_DOWNLOADED',
      accessType: 'download',
      reason: `Doctor downloading file: ${file.originalName}`,
      request,
    });

    const downloadUrl = resolveSecureDownloadUrl(file, record._id, { attachment: true });

    return Response.json(
      {
        message: 'File download initiated',
        file: {
          name: file.originalName,
          size: file.size,
          type: file.mimetype,
          downloadUrl,
          cloudinaryUrl: file.cloudinaryUrl ? downloadUrl : null,
        },
      },
      { headers: { 'Cache-Control': 'no-store', 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'GET /api/auth/doctor/patient-records/[patientId]/[recordId]/download',
    });
  }
}
