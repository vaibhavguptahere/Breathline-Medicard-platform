import { authenticateToken } from '@/middleware/auth';
import AuditLog from '@/models/AuditLog';
import connectDB from '@/lib/mongodb';
import { validatePagination } from '@/lib/validation';
import { handleApiError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';
import { recordAuditEvent } from '@/lib/services/auditService';

async function checkAdminAccess(auth) {
  if (auth.error) {
    return { error: auth.error, status: auth.status };
  }

  const { user } = auth;
  if (user.role !== 'admin') {
    return { error: 'Access denied: Admin role required', status: 403 };
  }

  return { success: true };
}

export async function GET(request) {
  const requestId = getRequestId(request);
  try {
    const auth = await authenticateToken(request);
    const adminCheck = await checkAdminAccess(auth);
    if (adminCheck.error) {
      if (!auth.error && auth.user) {
        await recordAuditEvent({
          action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
          actorId: auth.user._id,
          actorRole: auth.user.role,
          targetType: 'admin',
          description: 'Non-admin user attempted to view audit logs',
          severity: 'high',
          status: 'failure',
          request,
        });
      }
      return Response.json(
        { error: adminCheck.error, requestId },
        { status: adminCheck.status, headers: { 'X-Request-Id': requestId } }
      );
    }

    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action');
    const actorRole = searchParams.get('actorRole');
    const targetType = searchParams.get('targetType');
    const severity = searchParams.get('severity');
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const { page, limit, skip } = validatePagination(searchParams, { defaultLimit: 50, maxLimit: 200 });

    await connectDB();

    const query = {};
    if (action) query.action = action;
    if (actorRole) query.actorRole = actorRole;
    if (targetType) query.targetType = targetType;
    if (severity) query.severity = severity;

    if (startDate || endDate) {
      query.timestamp = {};
      if (startDate) {
        const start = new Date(startDate);
        if (!Number.isNaN(start.getTime())) query.timestamp.$gte = start;
      }
      if (endDate) {
        const end = new Date(endDate);
        if (!Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
          query.timestamp.$lte = end;
        }
      }
    }

    const [logs, total] = await Promise.all([
      AuditLog.find(query)
        .populate('actorId', 'email profile.firstName profile.lastName profile.specialization')
        .sort({ timestamp: -1 })
        .skip(skip)
        .limit(limit),
      AuditLog.countDocuments(query),
    ]);

    return Response.json(
      {
        logs: logs.map((log) => ({
          _id: log._id,
          action: log.action,
          actor: {
            _id: log.actorId?._id,
            email: log.actorId?.email,
            name: log.actorId
              ? `${log.actorId.profile?.firstName || ''} ${log.actorId.profile?.lastName || ''}`.trim()
              : 'System',
          },
          actorRole: log.actorRole,
          targetType: log.targetType,
          targetId: log.targetId,
          description: log.description,
          severity: log.severity,
          status: log.status,
          ipAddress: log.ipAddress,
          requestId: log.requestId,
          timestamp: log.timestamp,
          details: log.details,
        })),
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
      },
      { headers: { 'Cache-Control': 'no-store', 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'GET /api/admin/audit-logs' });
  }
}

export async function POST(request) {
  try {
    const auth = await authenticateToken(request);
    const adminCheck = await checkAdminAccess(auth);
    if (adminCheck.error) {
      return Response.json({ error: adminCheck.error }, { status: adminCheck.status });
    }

    const body = await request.json();
    const {
      action,
      actorRole,
      targetType,
      targetId,
      description,
      details,
      severity,
    } = body;

    if (!action || !actorRole) {
      return Response.json({ error: 'Missing required fields' }, { status: 400 });
    }

    await connectDB();

    const log = new AuditLog({
      action,
      actorId: auth.user._id,
      actorRole,
      targetType,
      targetId,
      description,
      details,
      severity: severity || 'low',
      ipAddress: request.headers.get('x-forwarded-for') || request.ip,
      userAgent: request.headers.get('user-agent'),
    });

    await log.save();

    return Response.json({ log }, { status: 201 });
  } catch (error) {
    console.error('Create audit log error:', error);
    return Response.json({ error: 'Internal server error' }, { status: 500 });
  }
}
