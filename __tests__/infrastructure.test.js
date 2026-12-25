import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockUploadStream,
  mockDestroy,
  mockResource,
  mockPrivateDownloadUrl,
  mockUrl,
  mockConfig,
  mockMongooseConnect,
  mockConnection,
} = vi.hoisted(() => ({
  mockUploadStream: vi.fn(),
  mockDestroy: vi.fn(),
  mockResource: vi.fn(),
  mockPrivateDownloadUrl: vi.fn(),
  mockUrl: vi.fn(),
  mockConfig: vi.fn(),
  mockMongooseConnect: vi.fn(),
  mockConnection: { readyState: 0 },
}));

vi.mock('cloudinary', () => ({
  v2: {
    config: (...args) => mockConfig(...args),
    uploader: {
      upload_stream: (...args) => mockUploadStream(...args),
      destroy: (...args) => mockDestroy(...args),
    },
    api: {
      resource: (...args) => mockResource(...args),
    },
    utils: {
      private_download_url: (...args) => mockPrivateDownloadUrl(...args),
    },
    url: (...args) => mockUrl(...args),
  },
}));

vi.mock('mongoose', () => ({
  default: {
    connect: (...args) => mockMongooseConnect(...args),
    connection: mockConnection,
  },
}));

import {
  uploadFileToCloudinary,
  deleteFileFromCloudinary,
  getFileFromCloudinary,
  getSignedFileUrl,
} from '@/lib/cloudinary';
import connectDB, { getDatabaseState } from '@/lib/mongodb';

describe('Cloudinary wrapper', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
    process.env.CLOUDINARY_API_KEY = 'test-key';
    process.env.CLOUDINARY_API_SECRET = 'test-secret';
  });

  it('uploads a file with authenticated delivery type by default', async () => {
    mockUploadStream.mockImplementationOnce((opts, cb) => ({
      end: () =>
        cb(null, {
          secure_url: 'https://res.cloudinary.com/test/raw/authenticated/v1/doc.pdf',
          public_id: 'medical-records/u1/doc',
          format: 'pdf',
          bytes: 1024,
          resource_type: 'raw',
          type: 'authenticated',
          created_at: '2026-01-01T00:00:00Z',
        }),
    }));

    const result = await uploadFileToCloudinary(
      new Uint8Array([1, 2, 3]),
      'lab report.pdf',
      'medical-records/u1',
      { mimeType: 'application/pdf' }
    );

    expect(mockUploadStream).toHaveBeenCalledWith(
      expect.objectContaining({
        resource_type: 'raw',
        type: 'authenticated',
        folder: 'medical-records/u1',
      }),
      expect.any(Function)
    );
    expect(result.accessType).toBe('authenticated');
    expect(result.publicId).toBe('medical-records/u1/doc');
  });

  it('wraps upload failure in ExternalServiceError', async () => {
    mockUploadStream.mockImplementationOnce((opts, cb) => ({
      end: () => cb(new Error('Upload rejected'), null),
    }));

    await expect(
      uploadFileToCloudinary(new Uint8Array([1]), 'doc.pdf', 'folder')
    ).rejects.toThrow('Cloudinary: Failed to upload file');
  });

  it('generates signed download URLs for authenticated and legacy upload assets', () => {
    mockPrivateDownloadUrl.mockReturnValueOnce('https://signed.cloudinary.com/private-doc');
    const authUrl = getSignedFileUrl({
      cloudinaryPublicId: 'medical-records/u1/doc',
      cloudinaryUrl: 'https://res.cloudinary.com/test/raw/authenticated/doc',
      storageAccessType: 'authenticated',
      mimetype: 'application/pdf',
      format: 'pdf',
    });
    expect(authUrl).toBe('https://signed.cloudinary.com/private-doc');
    expect(mockPrivateDownloadUrl).toHaveBeenCalledOnce();

    mockUrl.mockReturnValueOnce('https://signed.cloudinary.com/legacy-doc');
    const legacyUrl = getSignedFileUrl({
      cloudinaryPublicId: 'medical-records/u1/img',
      cloudinaryUrl: 'https://res.cloudinary.com/test/image/upload/img.png',
      mimetype: 'image/png',
    });
    expect(legacyUrl).toBe('https://signed.cloudinary.com/legacy-doc');
    expect(getSignedFileUrl(null)).toBeNull();
  });

  it('fails closed when Cloudinary credentials are missing', async () => {
    delete process.env.CLOUDINARY_API_SECRET;
    await expect(
      uploadFileToCloudinary(new Uint8Array([1]), 'a.pdf', 'folder')
    ).rejects.toThrow('not configured');
    await expect(deleteFileFromCloudinary('id')).rejects.toThrow('not configured');
    await expect(getFileFromCloudinary('id')).rejects.toThrow('not configured');
  });

  it('retries transient delete/fetch failures and throws on permanent errors', async () => {
    mockDestroy
      .mockRejectedValueOnce(Object.assign(new Error('temp'), { http_code: 503 }))
      .mockResolvedValueOnce({ result: 'ok' });
    const delRes = await deleteFileFromCloudinary('doc-id');
    expect(delRes).toEqual({ result: 'ok' });
    expect(mockDestroy).toHaveBeenCalledTimes(2);

    mockResource.mockRejectedValueOnce(Object.assign(new Error('missing'), { http_code: 404 }));
    await expect(getFileFromCloudinary('missing-id')).rejects.toThrow('Cloudinary');
    expect(mockResource).toHaveBeenCalledTimes(1);
  });
});

describe('MongoDB connection manager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (global.mongoose) {
      global.mongoose.conn = null;
      global.mongoose.promise = null;
    } else {
      global.mongoose = { conn: null, promise: null };
    }
    mockConnection.readyState = 0;
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/breathline_test';
  });

  it('reports connection state strings', () => {
    mockConnection.readyState = 0;
    expect(getDatabaseState()).toBe('disconnected');
    mockConnection.readyState = 1;
    expect(getDatabaseState()).toBe('connected');
  });

  it('throws DatabaseError when MONGODB_URI is missing', async () => {
    delete process.env.MONGODB_URI;
    await expect(connectDB()).rejects.toThrow('MONGODB_URI');
  });

  it('connects and retries on transient MongoDB error', async () => {
    const transient = new Error('temporary network issue');
    transient.name = 'MongoNetworkError';
    mockMongooseConnect
      .mockRejectedValueOnce(transient)
      .mockResolvedValueOnce({ connection: { readyState: 1 } });

    const conn = await connectDB();
    expect(conn).toBeTruthy();
    expect(mockMongooseConnect).toHaveBeenCalledTimes(2);
  });

  it('throws DatabaseError when connection fails permanently', async () => {
    mockMongooseConnect.mockRejectedValueOnce(new Error('bad auth'));
    await expect(connectDB()).rejects.toThrow('Failed to connect to database');
  });
});
