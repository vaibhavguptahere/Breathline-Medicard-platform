import { requireAuth } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import connectDB from '@/lib/mongodb';
import { isValidObjectId } from '@/lib/validation';
import { recordAuditEvent } from '@/lib/services/auditService';
import { handleApiError, NotFoundError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function DELETE(request, { params }) {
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
    const { accessId } = await params;

    if (!isValidObjectId(accessId)) {
      throw new ValidationError('Invalid doctor access ID');
    }

    await connectDB();

    const updateResult = await MedicalRecord.updateMany(
      {
        patientId: user._id,
        'accessPermissions.doctorId': accessId,
      },
      {
        $pull: {
          accessPermissions: {
            doctorId: accessId,
          },
        },
      }
    );

    if (updateResult.modifiedCount === 0) {
      throw new NotFoundError('Access permission not found');
    }

    await recordAuditEvent({
      action: 'PATIENT_REVOKED_ACCESS',
      actorId: user._id,
      actorRole: 'patient',
      targetType: 'doctor',
      targetId: accessId,
      description: `Patient revoked access from ${updateResult.modifiedCount} record(s)`,
      details: { recordsUpdated: updateResult.modifiedCount },
      severity: 'high',
      status: 'success',
      request,
    });

    return Response.json(
      {
        message: 'Access revoked successfully',
        recordsUpdated: updateResult.modifiedCount,
      },
      { headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'DELETE /api/auth/patient/shared-access/[accessId]',
    });
  }
}
