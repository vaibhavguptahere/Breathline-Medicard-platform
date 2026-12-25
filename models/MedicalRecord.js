import mongoose from 'mongoose';

const medicalRecordSchema = new mongoose.Schema({
  patientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 200,
  },
  description: {
    type: String,
    maxlength: 4000,
  },
  category: {
    type: String,
    enum: ['general', 'lab-results', 'prescription', 'imaging', 'emergency', 'consultation'],
    default: 'general',
  },
  files: [{
    filename: String,
    originalName: String,
    mimetype: String,
    size: Number,
    path: String,
    cloudinaryUrl: String,
    cloudinaryPublicId: String,
    format: String,
    storageAccessType: {
      type: String,
      enum: ['upload', 'authenticated', 'private'],
      default: 'upload',
    },
    encrypted: Boolean,
    uploadedAt: Date,
  }],
  metadata: {
    recordDate: Date,
    doctorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    hospital: String,
    isEmergencyVisible: {
      type: Boolean,
      default: false,
    },
  },
  accessPermissions: [{
    doctorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    granted: {
      type: Boolean,
      default: false,
    },
    grantedAt: {
      type: Date,
      default: Date.now,
    },
    expiresAt: Date,
    accessLevel: {
      type: String,
      enum: ['read', 'write', 'full'],
      default: 'read',
    },
  }],
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

medicalRecordSchema.pre('save', function updateTimestamp(next) {
  this.updatedAt = new Date();
  next();
});

export default mongoose.models.MedicalRecord || mongoose.model('MedicalRecord', medicalRecordSchema);
