import { v2 as cloudinary } from 'cloudinary';
import { withRetry } from './retry.js';
import { logger } from './logger.js';
import { ExternalServiceError } from './errors.js';
import { sanitizeFileName } from './validation.js';

function configureCloudinary() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (!cloudName || !apiKey || !apiSecret) {
    logger.warn('Cloudinary credentials are not fully configured');
    return false;
  }

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });

  return true;
}

configureCloudinary();

function mapResourceType(mimeType = '') {
  if (mimeType.startsWith('image/')) return 'image';
  return 'raw';
}

export async function uploadFileToCloudinary(
  fileBuffer,
  fileName,
  folder = 'medical-records',
  options = {}
) {
  if (!configureCloudinary()) {
    throw new ExternalServiceError('Cloudinary', 'Storage service is not configured');
  }

  const safeName = sanitizeFileName(fileName).replace(/\.[^/.]+$/, '');
  const accessType = options.accessType || 'authenticated';
  const resourceType = options.resourceType || (options.mimeType ? mapResourceType(options.mimeType) : 'auto');

  try {
    return await new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          resource_type: resourceType,
          type: accessType,
          folder,
          public_id: safeName,
          overwrite: false,
          use_filename: false,
          unique_filename: true,
        },
        (error, result) => {
          if (error) {
            reject(error);
          } else {
            resolve({
              url: result.secure_url,
              publicId: result.public_id,
              format: result.format,
              size: result.bytes,
              type: result.resource_type,
              accessType: result.type || accessType,
              uploadedAt: new Date(result.created_at),
            });
          }
        }
      );

      uploadStream.end(fileBuffer);
    });
  } catch (error) {
    logger.error('Cloudinary upload failed', { folder, error: error.message });
    throw new ExternalServiceError('Cloudinary', `Failed to upload file: ${error.message}`);
  }
}

export async function deleteFileFromCloudinary(publicId, options = {}) {
  if (!configureCloudinary()) {
    throw new ExternalServiceError('Cloudinary', 'Storage service is not configured');
  }

  try {
    return await withRetry(
      () =>
        cloudinary.uploader.destroy(publicId, {
          resource_type: options.resourceType || 'raw',
          type: options.accessType || 'authenticated',
        }),
      {
        retries: 2,
        baseDelayMs: 200,
        onRetry: (error, attempt, delay) => {
          logger.warn('Cloudinary delete retry', { publicId, attempt, delayMs: delay, error: error.message });
        },
      }
    );
  } catch (error) {
    logger.error('Cloudinary delete failed', { publicId, error: error.message });
    throw new ExternalServiceError('Cloudinary', 'Failed to delete file');
  }
}

export async function getFileFromCloudinary(publicId, options = {}) {
  if (!configureCloudinary()) {
    throw new ExternalServiceError('Cloudinary', 'Storage service is not configured');
  }

  try {
    return await withRetry(
      () =>
        cloudinary.api.resource(publicId, {
          resource_type: options.resourceType || 'image',
          type: options.accessType || 'upload',
        }),
      {
        retries: 2,
        baseDelayMs: 200,
        onRetry: (error, attempt, delay) => {
          logger.warn('Cloudinary fetch retry', { publicId, attempt, delayMs: delay, error: error.message });
        },
      }
    );
  } catch (error) {
    logger.error('Cloudinary fetch failed', { publicId, error: error.message });
    throw new ExternalServiceError('Cloudinary', 'Failed to fetch file metadata');
  }
}

/**
 * Generates a time-limited signed URL for accessing private/authenticated Cloudinary medical documents.
 * Falls back to the stored HTTPS URL only if it is already a legacy public upload without publicId.
 */
export function getSignedFileUrl(file, { expiresInSeconds = 300, attachment = false } = {}) {
  if (!file) return null;

  if (file.cloudinaryPublicId && configureCloudinary()) {
    const isLegacyUploadUrl =
      typeof file.cloudinaryUrl === 'string' && file.cloudinaryUrl.includes('/upload/');
    const deliveryType = isLegacyUploadUrl ? 'upload' : (file.storageAccessType || 'authenticated');
    const resourceType = file.mimetype ? mapResourceType(file.mimetype) : 'raw';
    const expiresAt = Math.floor(Date.now() / 1000) + expiresInSeconds;

    if (deliveryType === 'authenticated' || deliveryType === 'private') {
      return cloudinary.utils.private_download_url(file.cloudinaryPublicId, file.format || '', {
        resource_type: resourceType,
        type: deliveryType,
        expires_at: expiresAt,
        attachment,
      });
    }

    return cloudinary.url(file.cloudinaryPublicId, {
      resource_type: resourceType,
      type: 'upload',
      secure: true,
      sign_url: true,
      ...(attachment ? { flags: 'attachment' } : {}),
    });
  }

  return file.cloudinaryUrl || null;
}

export default cloudinary;
