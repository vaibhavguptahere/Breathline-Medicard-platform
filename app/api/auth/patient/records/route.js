import { requireAuth } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import connectDB from '@/lib/mongodb';
import {
  ALLOWED_RECORD_CATEGORIES,
  validatePagination,
  validateRecordPayload,
} from '@/lib/validation';
import { recordAuditEvent } from '@/lib/services/auditService';
import { handleApiError, ValidationError } from '@/lib/errors';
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
    const { searchParams } = new URL(request.url);
    const { page, limit, skip } = validatePagination(searchParams, { defaultLimit: 10, maxLimit: 100 });
    const category = searchParams.get('category');

    await connectDB();

    const query = { patientId: user._id };
    if (category && category !== 'all') {
      if (!ALLOWED_RECORD_CATEGORIES.includes(category)) {
        throw new ValidationError('Invalid category filter');
      }
      query.category = category;
    }

    const [records, total] = await Promise.all([
      MedicalRecord.find(query)
        .sort({ createdAt: -1 })
        .limit(limit)
        .skip(skip)
        .populate('metadata.doctorId', 'profile.firstName profile.lastName profile.specialization'),
      MedicalRecord.countDocuments(query),
    ]);

    return Response.json(
      {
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
    return handleApiError(error, { request, requestId, route: 'GET /api/auth/patient/records' });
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
    const validation = validateRecordPayload(body, { partial: false });
    if (!validation.valid) {
      throw new ValidationError(validation.errors[0], { errors: validation.errors });
    }

    await connectDB();

    const record = new MedicalRecord({
      patientId: user._id,
      title: validation.data.title,
      description: validation.data.description || '',
      category: validation.data.category,
      metadata: {
        recordDate: validation.data.recordDate || new Date(),
        isEmergencyVisible: validation.data.isEmergencyVisible || false,
      },
    });

    await record.save();

    await recordAuditEvent({
      action: 'MEDICAL_RECORD_CREATED',
      actorId: user._id,
      actorRole: 'patient',
      targetType: 'medical_record',
      targetId: record._id,
      description: `Patient created medical record (${record.category})`,
      details: { category: record.category, isEmergencyVisible: record.metadata.isEmergencyVisible },
      severity: 'low',
      status: 'success',
      request,
    });

    return Response.json(
      {
        message: 'Medical record created successfully',
        record,
      },
      { status: 201, headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'POST /api/auth/patient/records' });
  }
}
