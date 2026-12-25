import { requireAuth } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import connectDB from '@/lib/mongodb';
import { isValidObjectId } from '@/lib/validation';
import {
  resolveSecureDownloadUrl,
  logMedicalRecordAccess,
} from '@/lib/services/medicalRecordService';
import { handleApiError, NotFoundError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function GET(request, { params }) {
  const requestId = getRequestId(request);
  try {
    const auth = await requireAuth(request, ['patient']);
    if (auth.error) {
      return Response.json(
        { error: auth.error, code: auth.code, requestId },
        { status: auth.status, headers: { 'X-Request-Id': requestId } }
      );
    }

    const { user } = auth;
    const { recordId } = await params;
    const { searchParams } = new URL(request.url);
    const fileIndex = Number.parseInt(searchParams.get('fileIndex'), 10) || 0;

    if (!isValidObjectId(recordId)) {
      throw new ValidationError('Invalid record ID');
    }

    await connectDB();

    const record = await MedicalRecord.findOne({
      _id: recordId,
      patientId: user._id,
    });

    if (!record) {
      throw new NotFoundError('Record not found');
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
      reason: `Patient downloading own file: ${file.originalName}`,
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
          encrypted: file.encrypted || false,
        },
      },
      { headers: { 'Cache-Control': 'no-store', 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'GET /api/auth/patient/records/[recordId]/download',
    });
  }
}
