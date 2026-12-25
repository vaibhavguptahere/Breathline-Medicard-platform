import { requireAuth } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import User from '@/models/User';
import connectDB from '@/lib/mongodb';
import { isValidObjectId, validatePagination, ALLOWED_RECORD_CATEGORIES } from '@/lib/validation';
import { getActiveDoctorPermission } from '@/lib/services/medicalRecordService';
import { recordAccessLog, recordAuditEvent } from '@/lib/services/auditService';
import { handleApiError, AuthorizationError, NotFoundError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function GET(request, context) {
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
    if (!isValidObjectId(patientId)) {
      throw new ValidationError('Invalid patient ID');
    }

    const { searchParams } = new URL(request.url);
    const category = searchParams.get('category');
    const { page, limit, skip } = validatePagination(searchParams, { defaultLimit: 20, maxLimit: 100 });

    await connectDB();

    const query = {
      patientId,
      'accessPermissions.doctorId': user._id,
      'accessPermissions.granted': true,
    };

    if (category && category !== 'all') {
      if (!ALLOWED_RECORD_CATEGORIES.includes(category)) {
        throw new ValidationError('Invalid category filter');
      }
      query.category = category;
    }

    const accessCheck = await MedicalRecord.findOne(query);
    if (!accessCheck) {
      await recordAuditEvent({
        action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
        actorId: user._id,
        actorRole: 'doctor',
        targetType: 'patient',
        targetId: patientId,
        description: 'Doctor attempted to access patient records without permission',
        severity: 'high',
        status: 'failure',
        request,
      });
      throw new AuthorizationError('No access to patient records');
    }

    const doctorPermission = getActiveDoctorPermission(accessCheck, user._id);
    if (!doctorPermission || doctorPermission.expired) {
      await recordAuditEvent({
        action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
        actorId: user._id,
        actorRole: 'doctor',
        targetType: 'patient',
        targetId: patientId,
        description: 'Doctor attempted to access patient records with expired permission',
        severity: 'medium',
        status: 'failure',
        request,
      });
      throw new AuthorizationError('Access has expired');
    }

    const patient = await User.findById(patientId).select('profile email');
    if (!patient) {
      throw new NotFoundError('Patient not found');
    }

    const [records, total] = await Promise.all([
      MedicalRecord.find(query)
        .sort({ createdAt: -1 })
        .limit(limit)
        .skip(skip)
        .populate('metadata.doctorId', 'profile.firstName profile.lastName profile.specialization'),
      MedicalRecord.countDocuments(query),
    ]);

    await recordAccessLog({
      patientId,
      accessorId: user._id,
      accessType: 'view',
      accessReason: 'Doctor accessing patient records',
      request,
    });

    await recordAuditEvent({
      action: 'PATIENT_DATA_ACCESSED',
      actorId: user._id,
      actorRole: 'doctor',
      targetType: 'patient',
      targetId: patientId,
      description: `Doctor accessed ${records.length} patient medical record(s)`,
      details: { recordCount: records.length, category: category || 'all' },
      severity: 'low',
      status: 'success',
      request,
    });

    return Response.json(
      {
        patient: {
          id: patient._id,
          profile: patient.profile,
          email: patient.email,
          accessLevel: doctorPermission.accessLevel || 'read',
          accessGrantedAt: doctorPermission.grantedAt,
          accessExpiresAt: doctorPermission.expiresAt,
        },
        records,
        pagination: {
          total,
          page,
          limit,
          pages: Math.ceil(total / limit),
        },
      },
      { headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'GET /api/auth/doctor/patient-records/[patientId]',
    });
  }
}
