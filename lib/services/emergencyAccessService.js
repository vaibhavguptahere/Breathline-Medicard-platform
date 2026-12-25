import crypto from 'crypto';
import EmergencyQRToken from '../../models/EmergencyQRToken.js';
import User from '../../models/User.js';
import MedicalRecord from '../../models/MedicalRecord.js';
import { generateQRToken, verifyQRTokenDetailed, hashToken } from '../auth.js';
import { validateQrExpiry } from '../validation.js';
import {
  ValidationError,
  AuthenticationError,
  NotFoundError,
} from '../errors.js';
import { recordAuditEvent, recordAccessLog } from './auditService.js';

export async function issueEmergencyQRToken(patient, expiresIn = '24h', request = null) {
  const expiryCheck = validateQrExpiry(expiresIn);
  if (!expiryCheck.valid) {
    throw new ValidationError(expiryCheck.error);
  }

  const jti = crypto.randomUUID();
  const qrToken = generateQRToken(patient._id, expiryCheck.value, jti);
  const tokenHash = hashToken(qrToken);
  const expiresAt = new Date(Date.now() + expiryCheck.ms);

  await EmergencyQRToken.create({
    jti,
    patientId: patient._id,
    tokenHash,
    expiresIn: expiryCheck.value,
    expiresAt,
  });

  await recordAuditEvent({
    action: 'QR_TOKEN_GENERATED',
    actorId: patient._id,
    actorRole: 'patient',
    targetType: 'qr_token',
    targetId: patient._id,
    description: `Patient generated emergency QR token (expires in ${expiryCheck.value})`,
    details: { jti, expiresIn: expiryCheck.value, expiresAt: expiresAt.toISOString() },
    severity: 'medium',
    status: 'success',
    request,
  });

  return {
    qrToken,
    tokenId: jti,
    expiresIn: expiryCheck.value,
    expiresAt: expiresAt.toISOString(),
    generatedAt: new Date().toISOString(),
    patientName: `${patient.profile?.firstName || ''} ${patient.profile?.lastName || ''}`.trim(),
  };
}

export async function revokeEmergencyQRTokens(patient, tokenId = null, request = null) {
  const filter = {
    patientId: patient._id,
    revokedAt: null,
  };
  if (tokenId) {
    filter.jti = String(tokenId);
  }

  const result = await EmergencyQRToken.updateMany(filter, {
    $set: {
      revokedAt: new Date(),
      revokedBy: patient._id,
    },
  });

  await recordAuditEvent({
    action: 'QR_TOKEN_REVOKED',
    actorId: patient._id,
    actorRole: 'patient',
    targetType: 'qr_token',
    targetId: patient._id,
    description: tokenId
      ? `Patient revoked emergency QR token ${tokenId}`
      : `Patient revoked all active emergency QR tokens (${result.modifiedCount})`,
    details: { tokenId: tokenId || 'all', revokedCount: result.modifiedCount },
    severity: 'high',
    status: 'success',
    request,
  });

  return { revokedCount: result.modifiedCount };
}

export async function validateEmergencyQRToken(rawToken, request = null, actor = null) {
  const { decoded, reason } = verifyQRTokenDetailed(rawToken);
  if (!decoded) {
    const messages = {
      missing: 'QR token is required',
      malformed: 'Malformed emergency QR token',
      expired: 'Emergency QR token has expired',
      invalid_type: 'Invalid token type for emergency access',
      invalid: 'Invalid emergency QR token',
    };

    await recordAuditEvent({
      action: 'EMERGENCY_ACCESS_DENIED',
      actorId: actor?._id || null,
      actorRole: actor?.role || 'anonymous',
      targetType: 'qr_token',
      description: `Emergency QR verification failed: ${reason}`,
      details: { reason },
      severity: 'high',
      status: 'failure',
      request,
    });

    if (reason === 'missing' || reason === 'malformed') {
      throw new ValidationError(messages[reason]);
    }
    throw new AuthenticationError(messages[reason], `QR_TOKEN_${reason.toUpperCase()}`);
  }

  const tokenHash = hashToken(rawToken.trim());

  // Enforce revocation check when the token has a tracked jti record.
  if (decoded.jti) {
    const stored = await EmergencyQRToken.findOne({ jti: decoded.jti });
    if (stored) {
      if (stored.revokedAt) {
        await recordAuditEvent({
          action: 'EMERGENCY_ACCESS_DENIED',
          actorId: actor?._id || null,
          actorRole: actor?.role || 'anonymous',
          targetType: 'qr_token',
          targetId: stored.patientId,
          description: 'Attempted use of revoked emergency QR token',
          details: { jti: decoded.jti, reason: 'revoked' },
          severity: 'high',
          status: 'failure',
          request,
        });
        throw new AuthenticationError('Emergency QR token has been revoked', 'QR_TOKEN_REVOKED');
      }

      if (stored.tokenHash !== tokenHash) {
        throw new AuthenticationError('Invalid emergency QR token', 'QR_TOKEN_INVALID');
      }

      stored.lastUsedAt = new Date();
      stored.useCount = (stored.useCount || 0) + 1;
      await stored.save();
    } else {
      // Unknown jti means token was purged/never issued by this deployment
      throw new AuthenticationError('Emergency QR token is invalid or no longer active', 'QR_TOKEN_REVOKED');
    }
  }

  return {
    decoded,
    emergencyTokenId: decoded.jti || tokenHash.slice(0, 16),
  };
}

export async function accessEmergencyPatientData({ rawToken, emergencyUser = null, request = null }) {
  const { decoded, emergencyTokenId } = await validateEmergencyQRToken(rawToken, request, emergencyUser);

  const patient = await User.findById(decoded.userId).select(
    'role isActive profile.firstName profile.lastName profile.dateOfBirth profile.phone profile.emergencyContact'
  );

  if (!patient || patient.role !== 'patient' || !patient.isActive) {
    throw new NotFoundError('Patient not found');
  }

  // Strictly restrict emergency data to records explicitly flagged as emergency-visible
  const emergencyRecords = await MedicalRecord.find({
    patientId: patient._id,
    'metadata.isEmergencyVisible': true,
  }).select('title description category metadata.recordDate');

  const accessLog = await recordAccessLog({
    patientId: patient._id,
    accessorId: emergencyUser?._id || null,
    accessType: emergencyUser ? 'emergency-access' : 'qr-access',
    accessReason: 'Emergency QR code access',
    emergencyTokenId,
    request,
  });

  await recordAuditEvent({
    action: 'EMERGENCY_ACCESS_GRANTED',
    actorId: emergencyUser?._id || null,
    actorRole: emergencyUser?.role || 'anonymous',
    targetType: 'patient',
    targetId: patient._id,
    description: `Emergency QR access granted (${emergencyRecords.length} emergency-visible record(s))`,
    details: {
      accessId: String(accessLog._id),
      emergencyTokenId,
      recordCount: emergencyRecords.length,
    },
    severity: 'high',
    status: 'success',
    request,
  });

  // Explicitly exclude sensitive non-emergency fields (password, email, home address, full file lists)
  return {
    accessId: accessLog._id,
    patient: {
      profile: {
        firstName: patient.profile?.firstName || '',
        lastName: patient.profile?.lastName || '',
        dateOfBirth: patient.profile?.dateOfBirth || null,
        phone: patient.profile?.phone || null,
        emergencyContact: patient.profile?.emergencyContact || null,
      },
      emergencyRecords: emergencyRecords.map((record) => ({
        title: record.title,
        description: record.description,
        category: record.category,
        recordDate: record.metadata?.recordDate || null,
      })),
    },
  };
}
