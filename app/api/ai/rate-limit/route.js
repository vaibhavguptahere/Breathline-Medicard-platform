import { authenticateToken } from '@/middleware/auth';
import { aiDailyLimiter } from '@/lib/rateLimit';
import { handleApiError } from '@/lib/errors';

export async function GET(request) {
  try {
    const auth = await authenticateToken(request);
    if (auth.error) {
      return Response.json({ error: auth.error }, { status: auth.status });
    }

    const { user } = auth;
    const info = aiDailyLimiter.peek(String(user._id));

    return Response.json({
      dailyLimit: info.limit,
      used: info.used,
      remaining: info.remaining,
      resetTime: info.resetAt,
      percentage: Math.round((info.used / info.limit) * 100),
    });
  } catch (error) {
    return handleApiError(error, { request, route: 'GET /api/ai/rate-limit' });
  }
}
