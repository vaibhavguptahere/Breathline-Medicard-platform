import connectDB from '@/lib/mongodb';
import { authenticateToken } from '@/middleware/auth';
import { accessEmergencyPatientData } from '@/lib/services/emergencyAccessService';
import { emergencyAccessLimiter, enforceRateLimit } from '@/lib/rateLimit';
import { handleApiError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function POST(request) {
  const requestId = getRequestId(request);
  const rateLimitResponse = enforceRateLimit(
    request,
    emergencyAccessLimiter,
    'emergency-access'
  );
  if (rateLimitResponse) return rateLimitResponse;

  try {
    await connectDB();

    const body = await request.json();
    const qrToken = body?.qrToken;

    if (!qrToken || typeof qrToken !== 'string') {
      throw new ValidationError('QR token is required');
    }

    // Optionally attribute access if an authenticated emergency responder calls this endpoint
    let emergencyUser = null;
    if (request.headers.get('authorization')) {
      const auth = await authenticateToken(request);
      if (!auth.error && auth.user && auth.user.role === 'emergency') {
        emergencyUser = auth.user;
      }
    }

    const result = await accessEmergencyPatientData({
      rawToken: qrToken,
      emergencyUser,
      request,
    });

    return Response.json(
      {
        message: 'Emergency access granted',
        patient: result.patient,
        accessId: result.accessId,
      },
      {
        headers: {
          'Cache-Control': 'no-store',
          'X-Request-Id': requestId,
        },
      }
    );
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'POST /api/auth/emergency/access',
    });
  }
}
