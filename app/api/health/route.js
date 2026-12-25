import connectDB, { getDatabaseState } from '@/lib/mongodb';
import { getRequestId, logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const requestId = getRequestId(request);
  const startTime = Date.now();

  let dbStatus = 'not_configured';
  let httpStatus = 200;

  if (process.env.MONGODB_URI) {
    try {
      await connectDB();
      dbStatus = getDatabaseState();
      if (dbStatus !== 'connected') {
        httpStatus = 503;
      }
    } catch (error) {
      dbStatus = 'unreachable';
      httpStatus = 503;
      logger.warn('Health check database ping failed', {
        requestId,
        error: error.message,
      });
    }
  }

  return Response.json(
    {
      status: httpStatus === 200 ? 'ok' : 'degraded',
      service: 'breathline',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      latencyMs: Date.now() - startTime,
      checks: {
        database: dbStatus,
      },
    },
    {
      status: httpStatus,
      headers: {
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId,
      },
    }
  );
}
