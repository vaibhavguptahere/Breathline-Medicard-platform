process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-jwt-secret-key-not-for-production-use';
process.env.ENCRYPTION_KEY = 'test-only-encryption-key-not-for-production-use';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/breathline_test_isolated';
process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
process.env.CLOUDINARY_API_KEY = 'test-key';
process.env.CLOUDINARY_API_SECRET = 'test-secret';
