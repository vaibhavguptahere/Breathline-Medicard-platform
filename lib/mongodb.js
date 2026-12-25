import mongoose from 'mongoose';
import { withRetry } from './retry.js';
import { logger } from './logger.js';
import { DatabaseError } from './errors.js';

let cached = global.mongoose;

if (!cached) {
  cached = global.mongoose = { conn: null, promise: null };
}

export function getDatabaseState() {
  const states = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };
  return states[mongoose.connection.readyState] || 'unknown';
}

async function connectDB() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new DatabaseError('MONGODB_URI environment variable is not configured');
  }

  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (!cached.promise) {
    const opts = {
      bufferCommands: false,
      serverSelectionTimeoutMS: 5000,
    };

    cached.promise = withRetry(
      () => mongoose.connect(mongoUri, opts),
      {
        retries: 2,
        baseDelayMs: 250,
        maxDelayMs: 1500,
        onRetry: (error, attempt, delay) => {
          logger.warn('MongoDB connection retry', {
            attempt,
            delayMs: delay,
            error: error.message,
          });
        },
      }
    );
  }

  try {
    cached.conn = await cached.promise;
  } catch (error) {
    cached.promise = null;
    logger.error('MongoDB connection failed', { error });
    throw new DatabaseError('Failed to connect to database');
  }

  return cached.conn;
}

export default connectDB;
