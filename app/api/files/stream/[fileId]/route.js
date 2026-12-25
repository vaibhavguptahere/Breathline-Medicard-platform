import { authenticateToken } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import connectDB from '@/lib/mongodb';
import { isValidObjectId, sanitizeFileName } from '@/lib/validation';
import {
  canUserAccessRecord,
  authorizeEmergencyFileAccess,
  resolveSecureDownloadUrl,
} from '@/lib/services/medicalRecordService';
import { validateEmergencyQRToken } from '@/lib/services/emergencyAccessService';
import { recordAuditEvent } from '@/lib/services/auditService';
import { handleApiError, AuthorizationError, NotFoundError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function GET(request, { params }) {
  const requestId = getRequestId(request);
  try {
    const { fileId } = await params;
    const { searchParams } = new URL(request.url);
    const recordId = searchParams.get('recordId');
    const emergencyToken = searchParams.get('emergency');

    await connectDB();

    let user = null;
    let decodedQr = null;

    if (emergencyToken) {
      const qrResult = await validateEmergencyQRToken(emergencyToken, request);
      decodedQr = qrResult.decoded;
    } else {
      const auth = await authenticateToken(request);
      if (auth.error) {
        return new Response(auth.error, {
          status: auth.status,
          headers: { 'X-Request-Id': requestId },
        });
      }
      user = auth.user;
    }

    if (!recordId || !isValidObjectId(recordId)) {
      throw new ValidationError('Valid recordId is required');
    }

    const record = await MedicalRecord.findById(recordId);
    if (!record) {
      throw new NotFoundError('Record not found');
    }

    const file = record.files.find((f) => f.filename === fileId);
    if (!file) {
      throw new NotFoundError('File not found');
    }

    const access = decodedQr
      ? await authorizeEmergencyFileAccess(decodedQr, record)
      : canUserAccessRecord(user, record);

    if (!access.allowed) {
      await recordAuditEvent({
        action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
        actorId: user?._id || null,
        actorRole: user?.role || 'anonymous',
        targetType: 'file',
        targetId: record._id,
        description: `Denied file stream attempt (${access.reason})`,
        details: { reason: access.reason },
        severity: 'high',
        status: 'failure',
        request,
      });
      throw new AuthorizationError('Access denied');
    }

    if (file.cloudinaryUrl) {
      const signedUrl = resolveSecureDownloadUrl(file, record._id, { attachment: false });
      return Response.redirect(signedUrl, 307);
    }

    const safeName = sanitizeFileName(file.originalName);
    const contentType = file.mimetype || 'application/octet-stream';
    const content = `Medical document placeholder for ${safeName}. Actual binary content is stored in Cloudinary.`;

    return new Response(content, {
      headers: {
        'Content-Type': contentType.startsWith('text/') ? 'text/plain; charset=utf-8' : contentType,
        'Content-Disposition': `inline; filename="${safeName}"`,
        'Content-Length': String(Buffer.byteLength(content, 'utf8')),
        'Cache-Control': 'private, no-store',
        'X-Request-Id': requestId,
      },
    });
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'GET /api/files/stream/[fileId]' });
  }
}
