import connectDB from '@/lib/mongodb';
import { loginUser } from '@/lib/services/authService';
import { authLimiter, enforceRateLimit } from '@/lib/rateLimit';
import { handleApiError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function POST(request) {
  const requestId = getRequestId(request);
  const rateLimitResponse = enforceRateLimit(request, authLimiter, 'login');
  if (rateLimitResponse) return rateLimitResponse;

  try {
    await connectDB();
    const body = await request.json();
    const { token, user } = await loginUser(
      { email: body?.email, password: body?.password },
      request
    );

    return Response.json(
      {
        message: 'Login successful',
        token,
        user,
      },
      { headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'POST /api/auth/login' });
  }
}
