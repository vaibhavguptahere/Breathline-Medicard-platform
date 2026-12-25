import { requireAuth } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import connectDB from '@/lib/mongodb';
import {
  verifyDoctorCanWritePatient,
  validateAndUploadFiles,
  logMedicalRecordAccess,
} from '@/lib/services/medicalRecordService';
import { validateRecordPayload } from '@/lib/validation';
import { handleApiError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function POST(request, context) {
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
    const { patientId } = await context.params;

    const formData = await request.formData();
    const files = formData.getAll('files');
    const recordId = formData.get('recordId');

    await connectDB();

    // Enforce doctor write permission for this patient (and record if updating)
    let record = await verifyDoctorCanWritePatient(user, patientId, recordId || null);

    if (!record) {
      const payloadValidation = validateRecordPayload({
        title: formData.get('title'),
        description: formData.get('description') || '',
        category: formData.get('category') || 'general',
        recordDate: formData.get('recordDate') || undefined,
      });

      if (!payloadValidation.valid) {
        throw new ValidationError(payloadValidation.errors[0], { errors: payloadValidation.errors });
      }

      record = new MedicalRecord({
        patientId,
        title: payloadValidation.data.title,
        description: payloadValidation.data.description || '',
        category: payloadValidation.data.category,
        files: [],
        metadata: {
          doctorId: user._id,
          recordDate: payloadValidation.data.recordDate || new Date(),
          isEmergencyVisible: false,
        },
        accessPermissions: [
          {
            doctorId: user._id,
            granted: true,
            grantedAt: new Date(),
            accessLevel: 'write',
          },
        ],
      });
    }

    const fileData = await validateAndUploadFiles(
      files,
      `medical-records/${patientId}/doctor-uploads`
    );

    record.files.push(...fileData);

    if (!record.metadata.doctorId) {
      record.metadata.doctorId = user._id;
    }

    const recordDate = formData.get('recordDate');
    if (recordDate) {
      const parsedDate = new Date(recordDate);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new ValidationError('Invalid record date');
      }
      record.metadata.recordDate = parsedDate;
    }

    await record.save();

    await logMedicalRecordAccess({
      user,
      record,
      action: 'MEDICAL_RECORD_FILE_UPLOADED',
      accessType: 'upload',
      reason: `Doctor uploaded ${fileData.length} file(s) to record`,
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
    return handleApiError(error, {
      request,
      requestId,
      route: 'POST /api/auth/doctor/patient-records/[patientId]/upload',
    });
  }
}
