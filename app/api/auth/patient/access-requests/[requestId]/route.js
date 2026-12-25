import { NextResponse } from 'next/server';
import { requireAuth } from '@/middleware/auth';
import AccessRequest from '@/models/AccessRequest';
import MedicalRecord from '@/models/MedicalRecord';
import connectDB from '@/lib/mongodb';
import { isValidObjectId, ALLOWED_RECORD_CATEGORIES } from '@/lib/validation';
import { recordAuditEvent } from '@/lib/services/auditService';
import { handleApiError, AuthorizationError, NotFoundError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function PATCH(request, { params }) {
  const requestId = getRequestId(request);
  try {
    await connectDB();

    const auth = await requireAuth(request, ['patient']);
    if (auth.error) {
      return NextResponse.json(
        { error: auth.error, code: auth.code, requestId },
        { status: auth.status, headers: { 'X-Request-Id': requestId } }
      );
    }

    const { user } = auth;
    const { requestId: accessRequestId } = await params;

    if (!isValidObjectId(accessRequestId)) {
      throw new ValidationError('Invalid access request ID');
    }

    const body = await request.json();
    const { action, responseMessage, durationDays } = body;

    if (!['approve', 'deny'].includes(action)) {
      throw new ValidationError('Invalid action');
    }

    const accessRequest = await AccessRequest.findById(accessRequestId).populate(
      'doctorId',
      'profile.firstName profile.lastName profile.specialization email'
    );

    if (!accessRequest) {
      throw new NotFoundError('Access request not found');
    }

    if (accessRequest.patientId.toString() !== user._id.toString()) {
      await recordAuditEvent({
        action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
        actorId: user._id,
        actorRole: 'patient',
        targetType: 'access_request',
        targetId: accessRequest._id,
        description: 'Patient attempted to respond to another patient access request',
        severity: 'high',
        status: 'failure',
        request,
      });
      throw new AuthorizationError('Access denied');
    }

    const status = action === 'approve' ? 'approved' : 'denied';
    accessRequest.status = status;
    accessRequest.responseMessage = typeof responseMessage === 'string' ? responseMessage.slice(0, 500) : '';
    accessRequest.respondedAt = new Date();

    if (action === 'approve') {
      const parsedDays = Number.parseInt(durationDays, 10);
      const days = Number.isFinite(parsedDays) && parsedDays > 0 && parsedDays <= 365 ? parsedDays : 30;
      const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
      accessRequest.expiresAt = expiresAt;

      const recordCategories = accessRequest.recordCategories.includes('all')
        ? ALLOWED_RECORD_CATEGORIES
        : accessRequest.recordCategories;

      await MedicalRecord.updateMany(
        {
          patientId: user._id,
          category: { $in: recordCategories },
        },
        {
          $push: {
            accessPermissions: {
              doctorId: accessRequest.doctorId._id,
              granted: true,
              grantedAt: new Date(),
              expiresAt,
              accessLevel: accessRequest.accessLevel,
            },
          },
        }
      );
    }

    await accessRequest.save();

    await recordAuditEvent({
      action: action === 'approve' ? 'PATIENT_ACCESS_REQUEST_APPROVED' : 'PATIENT_ACCESS_REQUEST_REJECTED',
      actorId: user._id,
      actorRole: 'patient',
      targetType: 'access_request',
      targetId: accessRequest._id,
      description: `Patient ${status} doctor access request`,
      details: {
        doctorId: String(accessRequest.doctorId._id),
        accessLevel: accessRequest.accessLevel,
        status,
      },
      severity: 'medium',
      status: 'success',
      request,
    });

    return NextResponse.json(
      {
        message:
          status === 'approved'
            ? 'Access request approved successfully'
            : 'Access request denied successfully',
        request: accessRequest,
      },
      { headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'PATCH /api/auth/patient/access-requests/[requestId]',
    });
  }
}
