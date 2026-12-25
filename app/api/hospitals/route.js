import connectDB from '@/lib/mongodb';
import Hospital from '@/models/Hospital';
import { requireAuth } from '@/middleware/auth';
import { sanitizeString } from '@/lib/validation';
import { recordAuditEvent } from '@/lib/services/auditService';
import { handleApiError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function GET(request) {
  const requestId = getRequestId(request);
  try {
    await connectDB();

    const hospitals = await Hospital.find({ isActive: true })
      .select('_id name address phone email')
      .sort({ name: 1 });

    return Response.json({ hospitals }, { headers: { 'X-Request-Id': requestId } });
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'GET /api/hospitals' });
  }
}

export async function POST(request) {
  const requestId = getRequestId(request);
  try {
    const auth = await requireAuth(request, ['admin']);
    if (auth.error) {
      return Response.json(
        { error: auth.error, code: auth.code, requestId },
        { status: auth.status, headers: { 'X-Request-Id': requestId } }
      );
    }

    await connectDB();
    const body = await request.json();
    const name = sanitizeString(body?.name, { maxLength: 200 });

    if (!name) {
      throw new ValidationError('Hospital name is required');
    }

    const hospital = new Hospital({
      name,
      address: body.address,
      phone: sanitizeString(body.phone, { maxLength: 30 }),
      email: sanitizeString(body.email, { maxLength: 150 }),
      website: sanitizeString(body.website, { maxLength: 250 }),
      registrationNumber: sanitizeString(body.registrationNumber, { maxLength: 100 }),
      departments: Array.isArray(body.departments)
        ? body.departments.slice(0, 50).map((d) => sanitizeString(String(d), { maxLength: 80 }))
        : [],
    });

    await hospital.save();

    await recordAuditEvent({
      action: 'ADMIN_ACTION',
      actorId: auth.user._id,
      actorRole: 'admin',
      targetType: 'hospital',
      targetId: hospital._id,
      description: `Admin created hospital record: ${hospital.name}`,
      severity: 'medium',
      status: 'success',
      request,
    });

    return Response.json(hospital, { status: 201, headers: { 'X-Request-Id': requestId } });
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'POST /api/hospitals' });
  }
}
