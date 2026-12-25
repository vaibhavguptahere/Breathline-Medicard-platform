import connectDB from '@/lib/mongodb';
import { registerUser } from '@/lib/services/authService';
import { authLimiter, enforceRateLimit } from '@/lib/rateLimit';
import { handleApiError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function POST(request) {
  const requestId = getRequestId(request);
  const rateLimitResponse = enforceRateLimit(request, authLimiter, 'register');
  if (rateLimitResponse) return rateLimitResponse;

  try {
    await connectDB();
    const body = await request.json();
    const { token, user } = await registerUser(body, request);

    return Response.json(
      {
        message: 'User created successfully',
        token,
        user,
      },
      { status: 201, headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'POST /api/auth/register' });
  }
}

export const dynamic = 'force-dynamic';
