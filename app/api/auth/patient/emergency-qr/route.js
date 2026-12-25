import { requireAuth } from '@/middleware/auth';
import connectDB from '@/lib/mongodb';
import {
  issueEmergencyQRToken,
  revokeEmergencyQRTokens,
} from '@/lib/services/emergencyAccessService';
import { qrGenerationLimiter, enforceRateLimit } from '@/lib/rateLimit';
import { handleApiError } from '@/lib/errors';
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

    const rateLimitResponse = enforceRateLimit(
      request,
      qrGenerationLimiter,
      `qr:${auth.user._id}`
    );
    if (rateLimitResponse) return rateLimitResponse;

    await connectDB();
    const body = await request.json().catch(() => ({}));
    const expiresIn = body?.expiresIn || '24h';

    const result = await issueEmergencyQRToken(auth.user, expiresIn, request);

    return Response.json(result, {
      headers: {
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId,
      },
    });
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'POST /api/auth/patient/emergency-qr',
    });
  }
}

export async function DELETE(request) {
  const requestId = getRequestId(request);
  try {
    const auth = await requireAuth(request, ['patient']);
    if (auth.error) {
      return Response.json(
        { error: auth.error, code: auth.code, requestId },
        { status: auth.status, headers: { 'X-Request-Id': requestId } }
      );
    }

    await connectDB();
    const { searchParams } = new URL(request.url);
    const tokenId = searchParams.get('tokenId');

    const result = await revokeEmergencyQRTokens(auth.user, tokenId, request);

    return Response.json(
      {
        message:
          result.revokedCount > 0
            ? 'Emergency QR token(s) revoked successfully'
            : 'No active emergency QR tokens found to revoke',
        revokedCount: result.revokedCount,
      },
      { headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'DELETE /api/auth/patient/emergency-qr',
    });
  }
}
