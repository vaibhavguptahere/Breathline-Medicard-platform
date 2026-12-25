import { requireAuth } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import connectDB from '@/lib/mongodb';
import { validateAndUploadFiles } from '@/lib/services/medicalRecordService';
import { recordAuditEvent } from '@/lib/services/auditService';
import { validateRecordPayload } from '@/lib/validation';
import { handleApiError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function POST(request) {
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
    const formData = await request.formData();
    const files = formData.getAll('files');
    const isEmergencyVisible = formData.get('isEmergencyVisible') === 'true';

    const payloadValidation = validateRecordPayload({
      title: formData.get('title') || 'Uploaded Document',
      description: formData.get('description') || '',
      category: formData.get('category') || 'general',
      recordDate: formData.get('recordDate') || undefined,
      isEmergencyVisible,
    });

    if (!payloadValidation.valid) {
      throw new ValidationError(payloadValidation.errors[0], { errors: payloadValidation.errors });
    }

    await connectDB();

    const fileData = await validateAndUploadFiles(files, `medical-records/${user._id}`);

    const record = new MedicalRecord({
      patientId: user._id,
      title: payloadValidation.data.title,
      description: payloadValidation.data.description || '',
      category: payloadValidation.data.category,
      files: fileData,
      metadata: {
        recordDate: payloadValidation.data.recordDate || new Date(),
        isEmergencyVisible: payloadValidation.data.isEmergencyVisible || false,
      },
    });

    await record.save();

    await recordAuditEvent({
      action: 'MEDICAL_RECORD_FILE_UPLOADED',
      actorId: user._id,
      actorRole: 'patient',
      targetType: 'medical_record',
      targetId: record._id,
      description: `Patient uploaded ${fileData.length} file(s) to record`,
      details: { fileCount: fileData.length, category: record.category },
      severity: 'low',
      status: 'success',
      request,
    });

    return Response.json(
      {
        message: 'Files uploaded successfully',
        record,
      },
      { status: 201, headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'POST /api/auth/patient/upload' });
  }
}
