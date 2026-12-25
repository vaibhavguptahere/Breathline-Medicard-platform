import { requireAuth } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import User from '@/models/User';
import connectDB from '@/lib/mongodb';
import {
  ALLOWED_ACCESS_LEVELS,
  ALLOWED_RECORD_CATEGORIES,
  isValidObjectId,
  normalizeEmail,
} from '@/lib/validation';
import { recordAuditEvent } from '@/lib/services/auditService';
import { handleApiError, NotFoundError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function GET(request) {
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
    await connectDB();

    const recordsWithAccess = await MedicalRecord.find({
      patientId: user._id,
      'accessPermissions.granted': true,
    }).populate('accessPermissions.doctorId', 'profile.firstName profile.lastName profile.specialization profile.hospital email');

    const sharedAccessMap = new Map();

    recordsWithAccess.forEach((record) => {
      record.accessPermissions.forEach((permission) => {
        if (permission.granted && permission.doctorId) {
          const doctorId = permission.doctorId._id.toString();

          if (!sharedAccessMap.has(doctorId)) {
            const now = new Date();
            const status = permission.expiresAt && permission.expiresAt < now ? 'expired' : 'active';

            sharedAccessMap.set(doctorId, {
              id: doctorId,
              doctor: {
                name: `${permission.doctorId.profile?.firstName || ''} ${permission.doctorId.profile?.lastName || ''}`.trim(),
                email: permission.doctorId.email,
                specialization: permission.doctorId.profile?.specialization || 'General Practice',
                hospital: permission.doctorId.profile?.hospital || 'Not specified',
              },
              accessLevel: permission.accessLevel || 'read',
              status,
              grantedAt: permission.grantedAt,
              expiresAt: permission.expiresAt,
              recordCategories: ['all'],
              recordCount: 0,
            });
          }

          const access = sharedAccessMap.get(doctorId);
          access.recordCount++;
        }
      });
    });

    return Response.json(
      { sharedAccess: Array.from(sharedAccessMap.values()) },
      { headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'GET /api/auth/patient/shared-access' });
  }
}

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
    const body = await request.json();
    const { doctorId, doctorEmail, accessLevel = 'read', expiresIn = '30d', recordCategories } = body;

    if (!doctorId && !doctorEmail) {
      throw new ValidationError('Doctor ID or email is required');
    }

    if (!ALLOWED_ACCESS_LEVELS.includes(accessLevel)) {
      throw new ValidationError(`Invalid access level. Allowed: ${ALLOWED_ACCESS_LEVELS.join(', ')}`);
    }

    await connectDB();

    let doctor;
    if (doctorId) {
      if (!isValidObjectId(String(doctorId))) {
        throw new ValidationError('Invalid doctor ID');
      }
      doctor = await User.findById(doctorId);
    } else {
      doctor = await User.findOne({ email: normalizeEmail(doctorEmail), role: 'doctor' });
    }

    if (!doctor || doctor.role !== 'doctor') {
      throw new NotFoundError('Doctor not found');
    }

    const expirationDate = new Date();
    switch (expiresIn) {
      case '7d':
        expirationDate.setDate(expirationDate.getDate() + 7);
        break;
      case '30d':
        expirationDate.setDate(expirationDate.getDate() + 30);
        break;
      case '90d':
        expirationDate.setDate(expirationDate.getDate() + 90);
        break;
      case '1y':
        expirationDate.setFullYear(expirationDate.getFullYear() + 1);
        break;
      default:
        expirationDate.setDate(expirationDate.getDate() + 30);
    }

    const query = { patientId: user._id };
    if (Array.isArray(recordCategories) && recordCategories.length > 0 && !recordCategories.includes('all')) {
      const invalidCategories = recordCategories.filter((c) => !ALLOWED_RECORD_CATEGORIES.includes(c));
      if (invalidCategories.length > 0) {
        throw new ValidationError('Invalid record category provided');
      }
      query.category = { $in: recordCategories };
    }

    const updateResult = await MedicalRecord.updateMany(query, {
      $push: {
        accessPermissions: {
          doctorId: doctor._id,
          granted: true,
          grantedAt: new Date(),
          expiresAt: expirationDate,
          accessLevel,
        },
      },
    });

    await recordAuditEvent({
      action: 'PATIENT_ACCESS_GRANTED',
      actorId: user._id,
      actorRole: 'patient',
      targetType: 'doctor',
      targetId: doctor._id,
      description: `Patient granted ${accessLevel} access to ${updateResult.modifiedCount} record(s)`,
      details: {
        accessLevel,
        expiresAt: expirationDate.toISOString(),
        recordsUpdated: updateResult.modifiedCount,
      },
      severity: 'medium',
      status: 'success',
      request,
    });

    return Response.json(
      {
        message: 'Access shared successfully',
        accessId: `${doctor._id}_${Date.now()}`,
        recordsUpdated: updateResult.modifiedCount,
      },
      { status: 201, headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'POST /api/auth/patient/shared-access' });
  }
}
