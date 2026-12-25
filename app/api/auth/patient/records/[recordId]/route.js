import { requireAuth } from '@/middleware/auth';
import MedicalRecord from '@/models/MedicalRecord';
import connectDB from '@/lib/mongodb';
import { isValidObjectId, validateRecordPayload } from '@/lib/validation';
import { recordAuditEvent } from '@/lib/services/auditService';
import { handleApiError, NotFoundError, ValidationError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function GET(request, { params }) {
  const requestId = getRequestId(request);
  try {
    const auth = await requireAuth(request, ['patient']);
    if (auth.error) {
      return Response.json(
        { error: auth.error, code: auth.code, requestId },
        { status: auth.status, headers: { 'X-Request-Id': requestId } }
      );
    }

    const { user } = auth;
    const { recordId } = await params;

    if (!isValidObjectId(recordId)) {
      throw new ValidationError('Invalid record ID');
    }

    await connectDB();

    const record = await MedicalRecord.findOne({
      _id: recordId,
      patientId: user._id,
    });

    if (!record) {
      throw new NotFoundError('Record not found');
    }

    return Response.json({ record }, { headers: { 'X-Request-Id': requestId } });
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'GET /api/auth/patient/records/[recordId]',
    });
  }
}

export async function PUT(request, { params }) {
  const requestId = getRequestId(request);
  try {
    const auth = await requireAuth(request, ['patient']);
    if (auth.error) {
      return Response.json(
        { error: auth.error, code: auth.code, requestId },
        { status: auth.status, headers: { 'X-Request-Id': requestId } }
      );
    }

    const { user } = auth;
    const { recordId } = await params;

    if (!isValidObjectId(recordId)) {
      throw new ValidationError('Invalid record ID');
    }

    const body = await request.json();
    const validation = validateRecordPayload(body, { partial: true });
    if (!validation.valid) {
      throw new ValidationError(validation.errors[0], { errors: validation.errors });
    }

    const updateFields = { updatedAt: new Date() };
    if (validation.data.title !== undefined) updateFields.title = validation.data.title;
    if (validation.data.description !== undefined) updateFields.description = validation.data.description;
    if (validation.data.category !== undefined) updateFields.category = validation.data.category;
    if (validation.data.recordDate !== undefined) updateFields['metadata.recordDate'] = validation.data.recordDate;
    if (validation.data.isEmergencyVisible !== undefined) {
      updateFields['metadata.isEmergencyVisible'] = validation.data.isEmergencyVisible;
    }

    await connectDB();

    const record = await MedicalRecord.findOneAndUpdate(
      { _id: recordId, patientId: user._id },
      { $set: updateFields },
      { new: true, runValidators: true }
    );

    if (!record) {
      throw new NotFoundError('Record not found');
    }

    await recordAuditEvent({
      action: 'MEDICAL_RECORD_UPDATED',
      actorId: user._id,
      actorRole: 'patient',
      targetType: 'medical_record',
      targetId: record._id,
      description: 'Patient updated medical record',
      details: { updatedFields: Object.keys(updateFields).filter((k) => k !== 'updatedAt') },
      severity: 'low',
      status: 'success',
      request,
    });

    return Response.json(
      {
        message: 'Record updated successfully',
        record,
      },
      { headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'PUT /api/auth/patient/records/[recordId]',
    });
  }
}

export async function DELETE(request, { params }) {
  const requestId = getRequestId(request);
  try {
    const auth = await requireAuth(request, ['patient']);
    if (auth.error) {
      return Response.json(
        { error: auth.error, code: auth.code, requestId },
        { status: auth.status, headers: { 'X-Request-Id': requestId } }
      );
    }

    const { user } = auth;
    const { recordId } = await params;

    if (!isValidObjectId(recordId)) {
      throw new ValidationError('Invalid record ID');
    }

    await connectDB();

    const record = await MedicalRecord.findOneAndDelete({
      _id: recordId,
      patientId: user._id,
    });

    if (!record) {
      throw new NotFoundError('Record not found');
    }

    await recordAuditEvent({
      action: 'MEDICAL_RECORD_DELETED',
      actorId: user._id,
      actorRole: 'patient',
      targetType: 'medical_record',
      targetId: record._id,
      description: 'Patient deleted medical record',
      details: { category: record.category },
      severity: 'medium',
      status: 'success',
      request,
    });

    return Response.json(
      { message: 'Record deleted successfully' },
      { headers: { 'X-Request-Id': requestId } }
    );
  } catch (error) {
    return handleApiError(error, {
      request,
      requestId,
      route: 'DELETE /api/auth/patient/records/[recordId]',
    });
  }
}
