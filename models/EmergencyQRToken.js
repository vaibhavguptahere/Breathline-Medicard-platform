import mongoose from 'mongoose';

const emergencyQRTokenSchema = new mongoose.Schema({
  jti: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },
  patientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  tokenHash: {
    type: String,
    required: true,
    unique: true,
  },
  expiresIn: {
    type: String,
    required: true,
  },
  expiresAt: {
    type: Date,
    required: true,
  },
  revokedAt: {
    type: Date,
    default: null,
  },
  revokedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  lastUsedAt: {
    type: Date,
    default: null,
  },
  useCount: {
    type: Number,
    default: 0,
  },
}, {
  timestamps: true,
});

// Automatically purge expired records 30 days after expiry while preserving revocation history briefly
emergencyQRTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export default mongoose.models.EmergencyQRToken ||
  mongoose.model('EmergencyQRToken', emergencyQRTokenSchema);
