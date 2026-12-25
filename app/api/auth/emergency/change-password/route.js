import connectDB from '@/lib/mongodb';
import { requireAuth } from '@/middleware/auth';
import { changeUserPassword } from '@/lib/services/authService';
import { authLimiter, enforceRateLimit } from '@/lib/rateLimit';
import { handleApiError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function POST(request) {
  const requestId = getRequestId(request);
  const rateLimitResponse = enforceRateLimit(request, authLimiter, 'change-password');
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const auth = await requireAuth(request, ['emergency']);
    if (auth.error) {
      return Response.json(
        { error: auth.error, code: auth.code, requestId },
        { status: auth.status, headers: { 'X-Request-Id': requestId } }
      );
    }

    await connectDB();
    const body = await request.json();
    await changeUserPassword(auth.user, body, request);

    return Response.json(
      { message: 'Password changed successfully' },
      { headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'POST /api/auth/emergency/change-password',
    });
  }
}
