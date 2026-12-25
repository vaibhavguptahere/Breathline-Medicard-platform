import crypto from 'crypto';
import connectDB from '@/lib/mongodb';
import User from '@/models/User';
import { hashPassword } from '@/lib/auth';
import { isValidEmail, normalizeEmail, validatePassword } from '@/lib/validation';
import { recordAuditEvent } from '@/lib/services/auditService';
import { authLimiter, enforceRateLimit } from '@/lib/rateLimit';
import { handleApiError, AuthorizationError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

function timingSafeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function POST(request) {
  const requestId = getRequestId(request);
  const rateLimitResponse = enforceRateLimit(request, authLimiter, 'setup-admin');
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const setupToken = process.env.ADMIN_SETUP_TOKEN;
    if (!setupToken) {
      return Response.json(
        { error: 'Admin setup endpoint is disabled. Configure ADMIN_SETUP_TOKEN to enable bootstrap.' },
        { status: 403, headers: { 'X-Request-Id': requestId } }
      );
    }

    const providedToken = request.headers.get('x-setup-token') || '';
    if (!timingSafeEqualString(providedToken, setupToken)) {
      throw new AuthorizationError('Invalid setup token');
    }

    const adminEmail = normalizeEmail(process.env.ADMIN_EMAIL);
    const adminPassword = process.env.ADMIN_PASSWORD;
    const adminName = process.env.ADMIN_NAME || 'Admin';

    if (!isValidEmail(adminEmail)) {
      throw new ValidationError('ADMIN_EMAIL environment variable must be a valid email');
    }

    const passwordCheck = validatePassword(adminPassword);
    if (!passwordCheck.valid) {
      throw new ValidationError(`ADMIN_PASSWORD is invalid: ${passwordCheck.error}`);
    }

    await connectDB();

    const existingAdmin = await User.findOne({ email: adminEmail, role: 'admin' });
    if (existingAdmin) {
      return Response.json(
        {
          message: 'Admin account already exists',
          status: 'already_created',
        },
        { status: 200, headers: { 'X-Request-Id': requestId } }
      );
    }

    const hashedPassword = await hashPassword(adminPassword);

    const adminUser = new User({
      email: adminEmail,
      password: hashedPassword,
      role: 'admin',
      profile: {
        firstName: adminName,
        lastName: 'User',
        isAdmin: true,
      },
      isActive: true,
    });

    await adminUser.save();

    await recordAuditEvent({
      action: 'ADMIN_ACTION',
      actorId: adminUser._id,
      actorRole: 'admin',
      targetType: 'admin',
      targetId: adminUser._id,
      description: 'Initial admin account bootstrapped via setup token',
      severity: 'critical',
      status: 'success',
      request,
    });

    return Response.json(
      {
        message: 'Admin account created successfully',
        loginUrl: '/login',
        dashboardUrl: '/dashboard/admin',
      },
      { status: 201, headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'POST /api/admin/setup-admin' });
  }
}

export async function GET(request) {
  const requestId = getRequestId(request);
  try {
    await connectDB();
    const adminExists = await User.exists({ role: 'admin' });

    return Response.json(
      {
        adminExists: Boolean(adminExists),
        message: adminExists
          ? 'Admin account is already configured.'
          : 'Admin account is not yet configured.',
      },
      { headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'GET /api/admin/setup-admin' });
  }
}
