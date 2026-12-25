import { authenticateToken } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import connectDB from '@/lib/mongodb';
import { isValidObjectId } from '@/lib/validation';
import {
  canUserAccessRecord,
  authorizeEmergencyFileAccess,
  resolveSecureDownloadUrl,
  logMedicalRecordAccess,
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
    const fileIndex = Number.parseInt(searchParams.get('fileIndex'), 10) || 0;
    const emergencyToken = searchParams.get('emergency');

    await connectDB();

    let user = null;
    let decodedQr = null;
    let emergencyTokenId = undefined;

    if (emergencyToken) {
      const qrResult = await validateEmergencyQRToken(emergencyToken, request);
      decodedQr = qrResult.decoded;
      emergencyTokenId = qrResult.emergencyTokenId;
    } else {
      const auth = await authenticateToken(request);
      if (auth.error) {
        return Response.json(
          { error: auth.error, code: auth.code, requestId },
          { status: auth.status, headers: { 'X-Request-Id': requestId } }
        );
      }
      user = auth.user;
    }

    let record;
    if (recordId) {
      if (!isValidObjectId(recordId)) {
        throw new ValidationError('Invalid record ID');
      }
      record = await MedicalRecord.findById(recordId);
    } else {
      record = await MedicalRecord.findOne({ 'files.filename': fileId });
    }

    if (!record) {
      throw new NotFoundError('Record not found');
    }

    const file = record.files.find((f) => f.filename === fileId) || record.files[fileIndex];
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
        description: `Denied file view attempt (${access.reason})`,
        details: { reason: access.reason },
        severity: 'high',
        status: 'failure',
        request,
      });
      throw new AuthorizationError('Access denied');
    }

    await logMedicalRecordAccess({
      user,
      record,
      action: 'PATIENT_DATA_ACCESSED',
      accessType: 'view',
      reason: decodedQr
        ? 'Emergency QR access view'
        : `${user.role} viewing file: ${file.originalName}`,
      request,
      emergencyTokenId,
    });

    const fileStreamUrl = resolveSecureDownloadUrl(file, record._id, { attachment: false });
    let previewContent;

    if (file.mimetype?.startsWith('text/')) {
      previewContent = {
        type: 'text',
        url: fileStreamUrl,
        content: `Preview available for ${file.originalName}. Use the download URL to retrieve the original file.`,
      };
    } else if (file.mimetype === 'application/pdf') {
      previewContent = {
        type: 'pdf',
        content: 'PDF preview available via secure signed URL',
        url: fileStreamUrl,
      };
    } else if (file.mimetype?.startsWith('image/')) {
      previewContent = {
        type: 'image',
        url: fileStreamUrl,
        alt: file.originalName,
      };
    } else {
      previewContent = {
        type: 'unsupported',
        content: 'File preview not available for this file type. Please download to view.',
      };
    }

    return Response.json(
      {
        file: {
          id: file.filename,
          name: file.originalName,
          size: file.size,
          type: file.mimetype,
          encrypted: file.encrypted || false,
        },
        record: {
          id: record._id,
          title: record.title,
          description: record.description,
          category: record.category,
          recordDate: record.metadata?.recordDate,
        },
        preview: previewContent,
        accessLogged: true,
      },
      { headers: { 'Cache-Control': 'no-store', 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'GET /api/files/view/[fileId]' });
  }
}
