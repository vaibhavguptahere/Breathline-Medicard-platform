import mongoose from 'mongoose';

const accessLogSchema = new mongoose.Schema({
  patientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  accessorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: false,
    default: null,
  },
  recordId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'MedicalRecord',
  },
  accessType: {
    type: String,
    enum: ['view', 'download', 'upload', 'emergency-access', 'qr-access'],
    required: true,
  },
  accessReason: String,
  ipAddress: String,
  userAgent: String,
  timestamp: {
    type: Date,
    default: Date.now,
  },
  // Store non-reversible identifier/hash prefix only — never raw JWT tokens
  emergencyTokenId: String,
});

accessLogSchema.index({ patientId: 1, timestamp: -1 });
accessLogSchema.index({ accessorId: 1, timestamp: -1 });

export default mongoose.models.AccessLog || mongoose.model('AccessLog', accessLogSchema);
