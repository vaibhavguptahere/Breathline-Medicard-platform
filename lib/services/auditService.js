import AuditLog from '../../models/AuditLog.js';
import AccessLog from '../../models/AccessLog.js';
import { logger, redactSensitive, getClientMeta } from '../logger.js';

/**
 * Writes a sanitized security audit log entry.
 * Failures are logged via structured server logger without crashing the caller.
 */
export async function recordAuditEvent({
  action,
  actorId = null,
  actorRole = 'system',
  targetType = undefined,
  targetId = undefined,
  description = '',
  details = undefined,
  severity = 'low',
  status = 'success',
  request = null,
  meta = null,
}) {
  try {
    const clientMeta = meta || (request ? getClientMeta(request) : { ipAddress: 'unknown', userAgent: 'unknown', requestId: undefined });
    const sanitizedDetails = details ? redactSensitive(details) : undefined;

    const entry = await AuditLog.create({
      action,
      actorId: actorId || undefined,
      actorRole,
      targetType,
      targetId: targetId || undefined,
      description: String(description || '').slice(0, 500),
      details: sanitizedDetails,
      severity,
      status,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      requestId: clientMeta.requestId,
      timestamp: new Date(),
    });

    return entry;
  } catch (error) {
    logger.error('Failed to persist audit log event', {
      action,
      actorRole,
      error: error.message,
    });
    return null;
  }
}

/**
 * Records a medical record / emergency access log entry without ever storing raw tokens.
 */
export async function recordAccessLog({
  patientId,
  accessorId = null,
  recordId = undefined,
  accessType,
  accessReason,
  emergencyTokenId = undefined,
  request = null,
  meta = null,
}) {
  const clientMeta = meta || (request ? getClientMeta(request) : { ipAddress: 'unknown', userAgent: 'unknown' });

  const accessLog = new AccessLog({
    patientId,
    accessorId: accessorId || null,
    recordId,
    accessType,
    accessReason: String(accessReason || '').slice(0, 300),
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    emergencyTokenId,
  });

  await accessLog.save();
  return accessLog;
}
